// Package canonical is the canonical event JSON: nostr_event_raw.raw_json must be the same bytes
// the web app's TypeScript code computes for the same event, so encoding/json is not used (it
// escapes < > & and U+2028/U+2029). The shared vectors in test-vectors/canonical-event/ fix the
// bytes.
//
//   - `"` `\` and the NIP-01 short escapes \b \t \n \f \r;
//   - the other U+0000–U+001F as lowercase \u00xx;
//   - everything else verbatim as UTF-8.
//
// Strings that are not valid UTF-8 (a lone surrogate has no UTF-8 form) and numbers outside
// 0 .. 2^53-1 have no canonical form.
package canonical

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"unicode/utf16"
	"unicode/utf8"

	"fiatjaf.com/nostr"
)

// Event holds the NIP-01 fields as they are serialised.
type Event struct {
	ID        string
	PubKey    string
	CreatedAt int64
	Kind      int64
	Tags      [][]string
	Content   string
	Sig       string
}

// MaxSafeInteger is 2^53 - 1, the largest integer every JSON implementation reads exactly.
const MaxSafeInteger = 1<<53 - 1

// ErrNoCanonicalForm is wrapped by every serialisation and parse error.
var ErrNoCanonicalForm = errors.New("event has no canonical form")

func fail(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrNoCanonicalForm, fmt.Sprintf(format, args...))
}

// FromNostr converts a decoded khatru event.
func FromNostr(e nostr.Event) Event {
	return Event{
		ID:        e.ID.Hex(),
		PubKey:    e.PubKey.Hex(),
		CreatedAt: int64(e.CreatedAt),
		Kind:      int64(e.Kind),
		Tags:      tagsOf(e.Tags),
		Content:   e.Content,
		Sig:       hex.EncodeToString(e.Sig[:]),
	}
}

func tagsOf(tags nostr.Tags) [][]string {
	out := make([][]string, len(tags))
	for i, t := range tags {
		out[i] = []string(t)
	}
	return out
}

const hexDigits = "0123456789abcdef"

func appendString(dst []byte, s, field string) ([]byte, error) {
	if !utf8.ValidString(s) {
		return nil, fail("%s is not valid UTF-8", field)
	}
	dst = append(dst, '"')
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '"':
			dst = append(dst, '\\', '"')
		case '\\':
			dst = append(dst, '\\', '\\')
		case '\b':
			dst = append(dst, '\\', 'b')
		case '\t':
			dst = append(dst, '\\', 't')
		case '\n':
			dst = append(dst, '\\', 'n')
		case '\f':
			dst = append(dst, '\\', 'f')
		case '\r':
			dst = append(dst, '\\', 'r')
		default:
			if c < 0x20 {
				dst = append(dst, '\\', 'u', '0', '0', hexDigits[c>>4], hexDigits[c&0xf])
			} else {
				dst = append(dst, c)
			}
		}
	}
	return append(dst, '"'), nil
}

func appendInteger(dst []byte, n int64, field string) ([]byte, error) {
	if n < 0 || n > MaxSafeInteger {
		return nil, fail("%s must be an integer in 0 .. 2^53-1", field)
	}
	return strconv.AppendInt(dst, n, 10), nil
}

func appendTags(dst []byte, tags [][]string) ([]byte, error) {
	var err error
	dst = append(dst, '[')
	for i, tag := range tags {
		if i > 0 {
			dst = append(dst, ',')
		}
		dst = append(dst, '[')
		for j, v := range tag {
			if j > 0 {
				dst = append(dst, ',')
			}
			if dst, err = appendString(dst, v, fmt.Sprintf("tags[%d][%d]", i, j)); err != nil {
				return nil, err
			}
		}
		dst = append(dst, ']')
	}
	return append(dst, ']'), nil
}

// JSON is the canonical event JSON: field order id, pubkey, created_at, kind, tags, content, sig.
func JSON(e Event) ([]byte, error) {
	var err error
	b := make([]byte, 0, 256+len(e.Content))
	steps := []func() error{
		func() error { b = append(b, `{"id":`...); b, err = appendString(b, e.ID, "id"); return err },
		func() error { b = append(b, `,"pubkey":`...); b, err = appendString(b, e.PubKey, "pubkey"); return err },
		func() error {
			b = append(b, `,"created_at":`...)
			b, err = appendInteger(b, e.CreatedAt, "created_at")
			return err
		},
		func() error { b = append(b, `,"kind":`...); b, err = appendInteger(b, e.Kind, "kind"); return err },
		func() error { b = append(b, `,"tags":`...); b, err = appendTags(b, e.Tags); return err },
		func() error {
			b = append(b, `,"content":`...)
			b, err = appendString(b, e.Content, "content")
			return err
		},
		func() error { b = append(b, `,"sig":`...); b, err = appendString(b, e.Sig, "sig"); return err },
	}
	for _, step := range steps {
		if err := step(); err != nil {
			return nil, err
		}
	}
	return append(b, '}'), nil
}

// IDPreimage is the NIP-01 id serialisation [0,pubkey,created_at,kind,tags,content].
func IDPreimage(e Event) ([]byte, error) {
	var err error
	b := []byte("[0,")
	if b, err = appendString(b, e.PubKey, "pubkey"); err != nil {
		return nil, err
	}
	b = append(b, ',')
	if b, err = appendInteger(b, e.CreatedAt, "created_at"); err != nil {
		return nil, err
	}
	b = append(b, ',')
	if b, err = appendInteger(b, e.Kind, "kind"); err != nil {
		return nil, err
	}
	b = append(b, ',')
	if b, err = appendTags(b, e.Tags); err != nil {
		return nil, err
	}
	b = append(b, ',')
	if b, err = appendString(b, e.Content, "content"); err != nil {
		return nil, err
	}
	return append(b, ']'), nil
}

// HasDisallowedControl reports a control character other than tab, line feed and carriage return
// in the content or a tag. The NIP-01 serialisers disagree on those (nostr-tools writes \b, \f and
// \u00xx; the fiatjaf.com/nostr library under khatru writes them raw), so the same event would get
// two different ids. The relay accepts only events whose id both agree on (README, "Control characters").
func HasDisallowedControl(e Event) bool {
	bad := func(s string) bool {
		for i := 0; i < len(s); i++ {
			if c := s[i]; c < 0x20 && c != '\t' && c != '\n' && c != '\r' {
				return true
			}
		}
		return false
	}
	if bad(e.Content) {
		return true
	}
	for _, t := range e.Tags {
		for _, v := range t {
			if bad(v) {
				return true
			}
		}
	}
	return false
}

// ComputeID is the NIP-01 id (lowercase hex).
func ComputeID(e Event) (string, error) {
	pre, err := IDPreimage(e)
	if err != nil {
		return "", err
	}
	h := sha256.Sum256(pre)
	return hex.EncodeToString(h[:]), nil
}

var plainInteger = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)

// Parse reads event JSON text strictly: every NIP-01 field present with the right type, integers
// in 0 .. 2^53-1 without sign, fraction or exponent, and no string with a lone surrogate. Go's
// decoder would turn such an escape into U+FFFD, so strings are decoded here from the raw text.
// Other fields are ignored.
func Parse(raw []byte) (Event, error) {
	var fields map[string]json.RawMessage
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if err := dec.Decode(&fields); err != nil || fields == nil {
		return Event{}, fail("not a JSON object")
	}
	var e Event
	var err error
	str := func(name string, dst *string) error {
		v, ok := fields[name]
		if !ok {
			return fail("%s is missing", name)
		}
		*dst, err = decodeString(v, name)
		return err
	}
	integer := func(name string, dst *int64) error {
		v, ok := fields[name]
		if !ok {
			return fail("%s is missing", name)
		}
		s := string(bytes.TrimSpace(v))
		if !plainInteger.MatchString(s) {
			return fail("%s must be a non-negative integer", name)
		}
		n, perr := strconv.ParseInt(s, 10, 64)
		if perr != nil || n > MaxSafeInteger {
			return fail("%s is above 2^53-1", name)
		}
		*dst = n
		return nil
	}
	if err := str("id", &e.ID); err != nil {
		return Event{}, err
	}
	if err := str("pubkey", &e.PubKey); err != nil {
		return Event{}, err
	}
	if err := integer("created_at", &e.CreatedAt); err != nil {
		return Event{}, err
	}
	if err := integer("kind", &e.Kind); err != nil {
		return Event{}, err
	}
	if err := str("content", &e.Content); err != nil {
		return Event{}, err
	}
	if err := str("sig", &e.Sig); err != nil {
		return Event{}, err
	}
	rawTags, ok := fields["tags"]
	if !ok {
		return Event{}, fail("tags is missing")
	}
	var tagList []json.RawMessage
	if err := json.Unmarshal(rawTags, &tagList); err != nil || tagList == nil {
		return Event{}, fail("tags must be an array")
	}
	e.Tags = make([][]string, len(tagList))
	for i, rawTag := range tagList {
		var items []json.RawMessage
		if err := json.Unmarshal(rawTag, &items); err != nil || items == nil {
			return Event{}, fail("tags[%d] must be an array", i)
		}
		tag := make([]string, len(items))
		for j, item := range items {
			if tag[j], err = decodeString(item, fmt.Sprintf("tags[%d][%d]", i, j)); err != nil {
				return Event{}, err
			}
		}
		e.Tags[i] = tag
	}
	return e, nil
}

// decodeString decodes one JSON string literal, refusing lone surrogates.
func decodeString(raw json.RawMessage, field string) (string, error) {
	s := bytes.TrimSpace(raw)
	if len(s) < 2 || s[0] != '"' || s[len(s)-1] != '"' {
		return "", fail("%s must be a string", field)
	}
	s = s[1 : len(s)-1]
	out := make([]byte, 0, len(s))
	for i := 0; i < len(s); {
		c := s[i]
		if c == '"' || c < 0x20 {
			return "", fail("%s is not a valid JSON string", field)
		}
		if c != '\\' {
			r, size := utf8.DecodeRune(s[i:])
			if r == utf8.RuneError && size <= 1 {
				return "", fail("%s is not valid UTF-8", field)
			}
			out = append(out, s[i:i+size]...)
			i += size
			continue
		}
		if i+1 >= len(s) {
			return "", fail("%s ends inside an escape", field)
		}
		switch s[i+1] {
		case '"', '\\', '/':
			out = append(out, s[i+1])
			i += 2
		case 'b':
			out, i = append(out, '\b'), i+2
		case 'f':
			out, i = append(out, '\f'), i+2
		case 'n':
			out, i = append(out, '\n'), i+2
		case 'r':
			out, i = append(out, '\r'), i+2
		case 't':
			out, i = append(out, '\t'), i+2
		case 'u':
			r, ok := hex4(s, i+2)
			if !ok {
				return "", fail("%s has a bad \\u escape", field)
			}
			i += 6
			if utf16.IsSurrogate(r) {
				if r >= 0xDC00 { // a low surrogate first
					return "", fail("%s has a lone surrogate", field)
				}
				if i+1 >= len(s) || s[i] != '\\' || s[i+1] != 'u' {
					return "", fail("%s has a lone surrogate", field)
				}
				low, ok := hex4(s, i+2)
				if !ok || low < 0xDC00 || low > 0xDFFF {
					return "", fail("%s has a lone surrogate", field)
				}
				r = utf16.DecodeRune(r, low)
				i += 6
			}
			out = utf8.AppendRune(out, r)
		default:
			return "", fail("%s has a bad escape", field)
		}
	}
	return string(out), nil
}

func hex4(s []byte, at int) (rune, bool) {
	if at+4 > len(s) {
		return 0, false
	}
	n, err := strconv.ParseUint(string(s[at:at+4]), 16, 32)
	if err != nil {
		return 0, false
	}
	return rune(n), true
}
