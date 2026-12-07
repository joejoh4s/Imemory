package store

import (
	"encoding/hex"
	"regexp"
	"strings"
)

// Mentions: the accounts a post's or a comment's content names with NIP-21 profile references count
// as accounts the event interacts with (BlockTargets), so a blocked author cannot name the blocker
// in a caption or comment here. The rules are the same as the web app's, and both pass
// test-vectors/mentions/:
//
//   - `nostr:` (or `@nostr:`, or `@`, or nothing) followed by npub1… or nprofile1…, all lower or all
//     upper case, at most mentionMaxBech32 characters, a valid bech32 checksum and a 32-byte key
//     (an nprofile's TLV read as nostr-tools reads it: every entry whole, the first type 0 the key);
//   - none when the byte before is an ASCII letter, digit or one of `_/.-=?&#%+~:@`, or when an ASCII
//     letter, digit or `_` follows. Other characters, CJK text included, may stand next to it.
//
// The pattern lists both cases of ASCII instead of (?i): Go folds case by Unicode (ſ, K), the app's
// JavaScript does not, and both must read the same characters. bech32 (BIP-173) is decoded here, a
// few lines, rather than through another module.

const (
	bech32Charset    = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
	mentionMaxBech32 = 1000
)

// MentionKinds are the kinds whose content is read for references: posts and comments.
var MentionKinds = map[int64]bool{20: true, 1111: true}

var mentionReference = regexp.MustCompile(`(?:@?[nN][oO][sS][tT][rR]:|@)?([nN](?:[pP][uU][bB]|[pP][rR][oO][fF][iI][lL][eE])1[` +
	bech32Charset + strings.ToUpper(bech32Charset) + `]+)`)

func mentionNotBefore(b byte) bool {
	return isASCIIAlnum(b) || strings.IndexByte("_/.-=?&#%+~:@", b) >= 0
}

func mentionNotAfter(b byte) bool { return isASCIIAlnum(b) || b == '_' }

func isASCIIAlnum(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
}

func bech32Polymod(values []byte) uint32 {
	gen := [5]uint32{0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3}
	chk := uint32(1)
	for _, v := range values {
		top := chk >> 25
		chk = (chk&0x1ffffff)<<5 ^ uint32(v)
		for i := range 5 {
			if (top>>i)&1 == 1 {
				chk ^= gen[i]
			}
		}
	}
	return chk
}

// bech32Decode: the human-readable part and the data bytes of a lower-case bech32 string (checksum
// verified, 5-bit groups regrouped into bytes with no excess or non-zero padding), or ok false.
func bech32Decode(s string) (hrp string, data []byte, ok bool) {
	sep := strings.LastIndexByte(s, '1')
	if sep < 1 || len(s)-sep-1 < 6 {
		return "", nil, false
	}
	hrp = s[:sep]
	values := make([]byte, 0, len(hrp)*2+1+len(s)-sep-1)
	for i := 0; i < len(hrp); i++ {
		if hrp[i] < 33 || hrp[i] > 126 {
			return "", nil, false
		}
		values = append(values, hrp[i]>>5)
	}
	values = append(values, 0)
	for i := 0; i < len(hrp); i++ {
		values = append(values, hrp[i]&31)
	}
	words := make([]byte, 0, len(s)-sep-1)
	for i := sep + 1; i < len(s); i++ {
		v := strings.IndexByte(bech32Charset, s[i])
		if v < 0 {
			return "", nil, false
		}
		words = append(words, byte(v))
	}
	if bech32Polymod(append(values, words...)) != 1 {
		return "", nil, false
	}
	words = words[:len(words)-6]
	acc, bits := uint32(0), uint(0)
	for _, w := range words {
		acc = acc<<5 | uint32(w)
		bits += 5
		for bits >= 8 {
			bits -= 8
			data = append(data, byte(acc>>bits))
		}
		acc &= (1 << bits) - 1
	}
	if bits >= 5 || acc != 0 {
		return "", nil, false
	}
	return hrp, data, true
}

// mentionPubkey: the key a bech32 npub or nprofile names, or "".
func mentionPubkey(code string) string {
	if len(code) > mentionMaxBech32 {
		return ""
	}
	lower := strings.ToLower(code)
	if code != lower && code != strings.ToUpper(code) {
		return ""
	}
	hrp, data, ok := bech32Decode(lower)
	if !ok {
		return ""
	}
	switch hrp {
	case "npub":
		if len(data) == 32 {
			return hex.EncodeToString(data)
		}
	case "nprofile":
		var key []byte
		for rest := data; len(rest) > 0; {
			if len(rest) < 2 || len(rest) < 2+int(rest[1]) {
				return ""
			}
			t, v := rest[0], rest[2:2+int(rest[1])]
			rest = rest[2+int(rest[1]):]
			if t == 0 && key == nil {
				key = v
			}
		}
		if len(key) == 32 {
			return hex.EncodeToString(key)
		}
	}
	return ""
}

// ImagePubkeys: the accounts a post places on its images, NIP-68's imeta field
// `annotate-user <hex>:<x>:<y>`, once each, in order. Only the key is read: a place another app wrote
// without a `p` tag, or with coordinates the app would not draw, still names the account here, so
// the refusal never depends on how the place is written.
func ImagePubkeys(tags [][]string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, t := range tags {
		if len(t) == 0 || t[0] != "imeta" {
			continue
		}
		for _, field := range t[1:] {
			value, ok := strings.CutPrefix(field, "annotate-user ")
			if !ok {
				continue
			}
			pk, _, _ := strings.Cut(value, ":")
			if pubkeyHex.MatchString(pk) && !seen[pk] {
				seen[pk] = true
				out = append(out, pk)
			}
		}
	}
	return out
}

// ContentPubkeys: the accounts `content` references, once each, in order of first appearance.
func ContentPubkeys(content string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, m := range mentionReference.FindAllStringSubmatchIndex(content, -1) {
		start, end := m[0], m[1]
		if start > 0 && mentionNotBefore(content[start-1]) {
			continue
		}
		if end < len(content) && mentionNotAfter(content[end]) {
			continue
		}
		if pk := mentionPubkey(content[m[2]:m[3]]); pk != "" && !seen[pk] {
			seen[pk] = true
			out = append(out, pk)
		}
	}
	return out
}
