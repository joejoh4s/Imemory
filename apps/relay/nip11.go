package main

import (
	"fiatjaf.com/nostr/nip11"

	"imemory/relay/internal/policy"
)

// nip11Limit is the NIP-11 limitation document: what policy.Check enforces.
func nip11Limit() nip11.RelayLimitationDocument {
	return nip11.RelayLimitationDocument{
		MaxMessageLength:    policy.MaxMessageBytes,
		MaxLimit:            policy.MaxQueryLimit,
		DefaultLimit:        policy.MaxQueryLimit,
		MaxEventTags:        policy.MaxTags,
		MaxContentLength:    policy.MaxEventBytes,
		CreatedAtLowerLimit: int64(policy.MaxCreatedAtSkew.Seconds()),
		CreatedAtUpperLimit: int64(policy.MaxCreatedAtSkew.Seconds()),
		// Any valid signature of an allowed kind is accepted; abuse is held off by rate limits
		RestrictedWrites: true,
	}
}
