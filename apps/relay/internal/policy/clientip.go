package policy

import (
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// TrustedProxyHops reads TRUSTED_PROXY_HOPS: 0..10, default 0.
func TrustedProxyHops(env string) (int, error) {
	if env == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(env)
	if err != nil || n < 0 || n > 10 {
		return 0, fmt.Errorf("TRUSTED_PROXY_HOPS must be 0..10, got %q", env)
	}
	return n, nil
}

// ClientIP is the client's address. Behind `hops` proxies we run (each appends the address it
// received the request from to X-Forwarded-For) it is the entry that many places from the right;
// a client can write anything at the left of the header, so that is never read. With no proxy
// (hops 0) the relay sees the socket itself.
func ClientIP(r *http.Request, hops int) string {
	if r == nil {
		return ""
	}
	if hops == 0 {
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		return NormalizeIP(host)
	}
	var list []string
	for _, h := range r.Header.Values("X-Forwarded-For") {
		for _, part := range strings.Split(h, ",") {
			if p := strings.TrimSpace(part); p != "" {
				list = append(list, p)
			}
		}
	}
	if len(list) < hops {
		return ""
	}
	return NormalizeIP(list[len(list)-hops])
}

var ipv4WithPort = regexp.MustCompile(`^\d{1,3}(\.\d{1,3}){3}:\d+$`)
var bracketed = regexp.MustCompile(`^\[([^\]]+)\](?::\d+)?$`)

// NormalizeIP returns a bare address (an IPv4 port or IPv6 brackets removed, IPv4-mapped IPv6 as
// IPv4, lowercase), or "" — the same rules as the web app's.
func NormalizeIP(value string) string {
	v := strings.TrimSpace(value)
	if m := bracketed.FindStringSubmatch(v); m != nil {
		v = m[1]
	} else if ipv4WithPort.MatchString(v) {
		v = v[:strings.LastIndex(v, ":")]
	}
	if strings.HasPrefix(strings.ToLower(v), "::ffff:") {
		if ip := net.ParseIP(v[7:]); ip != nil && ip.To4() != nil && !strings.Contains(v[7:], ":") {
			v = v[7:]
		}
	}
	ip := net.ParseIP(v)
	if ip == nil {
		return ""
	}
	return strings.ToLower(v)
}
