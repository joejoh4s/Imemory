// The relay: khatru with the event table in PostgreSQL (schema.sql). README.md describes what it
// takes, stores and serves.
//
//	RELAY_DATABASE_URL            the relay database (PostgreSQL)
//	RELAY_LISTEN                  public websocket address (default :7777)
//	TRUSTED_PROXY_HOPS            proxies in front of the relay that append X-Forwarded-For (default 0)
//	RELAY_TERMS_URL               NIP-11 terms_of_service
//	RELAY_PUBLIC_URL              the relay's public websocket URL(s), comma-separated: a NIP-62 request
//	                              to vanish must name one (or ALL_RELAYS). Unset: only ALL_RELAYS
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"iter"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"fiatjaf.com/nostr"
	"fiatjaf.com/nostr/eventstore"
	"fiatjaf.com/nostr/khatru"
	"github.com/jackc/pgx/v5/pgxpool"

	"imemory/relay/internal/policy"
	"imemory/relay/internal/store"
)

type config struct {
	databaseURL, listen, termsURL string
	hops                          int
	// publicURLs: RELAY_PUBLIC_URL
	publicURLs []string
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func loadConfig() (config, error) {
	hops, err := policy.TrustedProxyHops(os.Getenv("TRUSTED_PROXY_HOPS"))
	if err != nil {
		return config{}, err
	}
	c := config{
		databaseURL: os.Getenv("RELAY_DATABASE_URL"),
		listen:      env("RELAY_LISTEN", ":7777"),
		termsURL:    os.Getenv("RELAY_TERMS_URL"),
		hops:        hops,
	}
	for _, u := range strings.Split(os.Getenv("RELAY_PUBLIC_URL"), ",") {
		if strings.TrimSpace(u) == "" {
			continue
		}
		if policy.NormalizeRelayURL(u) == "" {
			return c, fmt.Errorf("RELAY_PUBLIC_URL: %q is not a ws:// or wss:// URL", u)
		}
		c.publicURLs = append(c.publicURLs, strings.TrimSpace(u))
	}
	if c.databaseURL == "" {
		return c, errors.New("RELAY_DATABASE_URL is required")
	}
	return c, nil
}

// pool opens a connection pool whose sessions use UTC: the event table's timestamps are
// `timestamp without time zone` holding UTC, as the app writes them.
func pool(ctx context.Context, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	cfg.ConnConfig.RuntimeParams["application_name"] = "imemory-relay"
	return pgxpool.NewWithConfig(ctx, cfg)
}

// requiredTables are created from schema.sql; the relay does not create or migrate its schema.
var requiredTables = []string{"nostr_event_raw", "nostr_event_tags", "relay_outbox", "user_blocks", "account_deletions"}

func checkSchema(ctx context.Context, db *pgxpool.Pool) error {
	for _, t := range requiredTables {
		var ok bool
		if err := db.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`, t).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("table %s is missing (apply schema.sql)", t)
		}
	}
	return nil
}

func main() {
	health := flag.Bool("healthcheck", false, "GET /healthz on RELAY_LISTEN and exit 0 when it answers")
	flag.Parse()
	if *health {
		os.Exit(healthcheck())
	}

	cfg, err := loadConfig()
	if err != nil {
		log.Fatalf("relay: %v", err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := pool(ctx, cfg.databaseURL)
	if err != nil {
		log.Fatalf("relay: database: %v", err)
	}
	defer db.Close()
	if err := checkSchema(ctx, db); err != nil {
		log.Fatalf("relay: %v", err)
	}

	if cfg.hops == 0 {
		log.Printf("relay: TRUSTED_PROXY_HOPS is 0; client addresses are the socket peers")
	}
	if len(cfg.publicURLs) == 0 {
		log.Printf("relay: RELAY_PUBLIC_URL is not set; only requests to vanish to ALL_RELAYS are taken")
	}

	r := newRelay(&store.Store{DB: db, OwnURLs: cfg.publicURLs}, policy.DefaultLimits(), cfg)
	go r.vanishLoop(ctx)

	public := &http.Server{Addr: cfg.listen, Handler: r.khatru, ReadHeaderTimeout: 10 * time.Second}
	errs := make(chan error, 1)
	go func() { errs <- public.ListenAndServe() }()
	log.Printf("relay: listening on %s", cfg.listen)

	select {
	case <-ctx.Done():
	case err := <-errs:
		log.Printf("relay: %v", err)
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	r.khatru.DisconnectAll()
	_ = public.Shutdown(shutdown)
}

func healthcheck() int {
	addr := env("RELAY_LISTEN", ":7777")
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://" + addr + "/healthz")
	if err != nil {
		return 1
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

type relay struct {
	khatru *khatru.Relay
	store  *store.Store
	limits policy.Limits
	cfg    config
	now    func() time.Time
}

func newRelay(s *store.Store, limits policy.Limits, cfg config) *relay {
	r := &relay{store: s, limits: limits, cfg: cfg, now: time.Now}
	rl := khatru.NewRelay()
	rl.Info.Name = "Imemory"
	rl.Info.Description = "An image-first Nostr relay. Deleted events, and every event of an account that asked to vanish (NIP-62), " +
		"stop being served at once."
	rl.Info.Software = "https://pkg.go.dev/fiatjaf.com/nostr/khatru"
	rl.Info.Version = "imemory-relay"
	rl.Info.SupportedNIPs = []any{1, 9, 11, 18, 22, 25, 42, 46, 62, 65, 68, 70}
	rl.Info.Limitation = &nip11Limitation
	if cfg.termsURL != "" {
		rl.Info.Malformed = map[string]any{"terms_of_service": cfg.termsURL}
	}
	rl.MaxMessageSize = policy.MaxMessageBytes

	rl.OnEvent = r.onEvent
	rl.StoreEvent = r.storeEvent
	rl.ReplaceEvent = r.storeEvent
	// Deletion runs where the kind:5 is stored, in the same transaction; the per-target pass that
	// khatru runs afterwards finds nothing (queryStored answers internal calls with nothing) and
	// DeleteEvent changes nothing
	rl.DeleteEvent = func(context.Context, nostr.ID) error { return nil }
	rl.AllowDeleting = func(_ context.Context, target, deletion nostr.Event) bool { return target.PubKey == deletion.PubKey }
	rl.QueryStored = r.queryStored
	rl.OnRequest = r.onRequest
	rl.Router().HandleFunc("/healthz", r.healthz)
	r.khatru = rl
	return r
}

var nip11Limitation = nip11Limit()

func (r *relay) healthz(w http.ResponseWriter, req *http.Request) {
	ctx, cancel := context.WithTimeout(req.Context(), 3*time.Second)
	defer cancel()
	if err := r.store.DB.Ping(ctx); err != nil {
		http.Error(w, "database unavailable", http.StatusServiceUnavailable)
		return
	}
	w.Write([]byte("ok"))
}

func (r *relay) clientIP(ctx context.Context) string {
	return policy.ClientIP(khatru.GetRequest(ctx), r.cfg.hops)
}

func (r *relay) onEvent(ctx context.Context, evt nostr.Event) (bool, string) {
	now := r.now()
	ip := r.clientIP(ctx)
	if evt.Kind == policy.NIP46Kind {
		if !r.limits.NIP46PerIP.Allow(ip, now) {
			return true, "rate-limited: too many signer messages"
		}
	} else {
		if !r.limits.EventsPerIP.Allow(ip, now) {
			return true, "rate-limited: too many events from this address"
		}
		if !r.limits.EventsPerPubkey.Allow(evt.PubKey.Hex(), now) {
			return true, "rate-limited: too many events from this key"
		}
	}
	return policy.Check(evt, now)
}

func (r *relay) storeEvent(ctx context.Context, evt nostr.Event) error {
	_, err := r.store.Save(ctx, evt)
	switch {
	case errors.Is(err, store.ErrDuplicate):
		return eventstore.ErrDupEvent
	case errors.Is(err, store.ErrDeleted), errors.Is(err, store.ErrOlderList), errors.Is(err, store.ErrBlocked),
		errors.Is(err, store.ErrVanished), errors.Is(err, store.ErrVanishNotForUs):
		// refusals whose words the client may see
		return err
	case err != nil:
		log.Printf("relay: store %s: %v", evt.ID.Hex(), err)
		return errors.New("error: could not store the event")
	}
	if evt.Kind == policy.VanishKind {
		r.wakeVanish()
	}
	return nil
}

func (r *relay) onRequest(ctx context.Context, f nostr.Filter) (bool, string) {
	if !r.limits.ReqsPerIP.Allow(r.clientIP(ctx), r.now()) {
		return true, "rate-limited: too many requests"
	}
	if f.Search != "" {
		return true, "unsupported: search is not supported"
	}
	return false, ""
}

func (r *relay) queryStored(ctx context.Context, f nostr.Filter) iter.Seq[nostr.Event] {
	return func(yield func(nostr.Event) bool) {
		if khatru.IsInternalCall(ctx) {
			return
		}
		events, err := r.store.QueryEvents(ctx, f, policy.MaxQueryLimit)
		if err != nil {
			// A client that closes the subscription (or the connection) cancels its query
			if ctx.Err() == nil {
				log.Printf("relay: query: %v", err)
			}
			return
		}
		for _, e := range events {
			if !yield(e) {
				return
			}
		}
	}
}

// vanishBatchSize: event rows one VanishBatch transaction deletes at most
const vanishBatchSize = 500

// vanishWake is signalled after a request to vanish is stored; the loop also looks every 30 seconds
// (another relay instance's request, a batch that failed)
var vanishWake = make(chan struct{}, 1)

func (r *relay) wakeVanish() {
	select {
	case vanishWake <- struct{}{}:
	default:
	}
}

// vanishLoop deletes the old event rows of accounts that asked to vanish, a batch per transaction,
// until none is waiting (store.VanishBatch)
func (r *relay) vanishLoop(ctx context.Context) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		for ctx.Err() == nil {
			res, err := r.store.VanishBatch(ctx, vanishBatchSize)
			var failed *store.VanishFailed
			if errors.As(err, &failed) {
				// Recorded on the request, which waits five minutes; the others go on
				log.Printf("relay: vanish batch: %v", err)
				continue
			}
			if err != nil {
				log.Printf("relay: vanish batch: %v", err)
				break
			}
			if res.Request == "" {
				break
			}
			if res.Done {
				log.Printf("relay: request to vanish %s: every older event deleted", res.Request)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-vanishWake:
		}
	}
}
