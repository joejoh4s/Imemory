package policy

import (
	"sync"
	"time"
)

// Limiter is a token bucket per key (an IP address or a pubkey), in process memory: several relay
// instances each count on their own.
type Limiter struct {
	rate      float64 // tokens per second
	burst     float64
	mu        sync.Mutex
	buckets   map[string]*bucket
	lastSweep time.Time
}

type bucket struct {
	tokens float64
	at     time.Time
}

// NewLimiter allows `perMinute` events per key on average, `burst` at once.
func NewLimiter(perMinute, burst int) *Limiter {
	return &Limiter{rate: float64(perMinute) / 60, burst: float64(burst), buckets: map[string]*bucket{}}
}

// Allow takes one token for key.
func (l *Limiter) Allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweep(now)
	b, ok := l.buckets[key]
	if !ok {
		b = &bucket{tokens: l.burst, at: now}
		l.buckets[key] = b
	}
	if elapsed := now.Sub(b.at).Seconds(); elapsed > 0 {
		b.tokens = min(l.burst, b.tokens+elapsed*l.rate)
		b.at = now
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// sweep drops full buckets once a minute, so idle keys do not accumulate.
func (l *Limiter) sweep(now time.Time) {
	if now.Sub(l.lastSweep) < time.Minute {
		return
	}
	l.lastSweep = now
	for k, b := range l.buckets {
		if b.tokens+now.Sub(b.at).Seconds()*l.rate >= l.burst {
			delete(l.buckets, k)
		}
	}
}

// Size is the number of keys held (tests).
func (l *Limiter) Size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.buckets)
}

// Limits are the relay's provisional rate limits (README, "Intake rules").
type Limits struct {
	EventsPerIP     *Limiter
	EventsPerPubkey *Limiter
	NIP46PerIP      *Limiter
	ReqsPerIP       *Limiter
}

func DefaultLimits() Limits {
	return Limits{
		EventsPerIP:     NewLimiter(120, 60),
		EventsPerPubkey: NewLimiter(30, 30),
		NIP46PerIP:      NewLimiter(300, 120),
		ReqsPerIP:       NewLimiter(600, 200),
	}
}
