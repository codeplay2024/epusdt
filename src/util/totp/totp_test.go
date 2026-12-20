package totp

import (
	"testing"
	"time"
)

func TestVerifyAcceptsCurrentCodeAndRejectsReplay(t *testing.T) {
	secret, err := GenerateSecret()
	if err != nil {
		t.Fatal(err)
	}
	now := time.Unix(1_700_000_000, 0)
	code, err := Code(secret, now)
	if err != nil {
		t.Fatal(err)
	}
	step, ok := Verify(secret, code, now, 0)
	if !ok {
		t.Fatal("expected current code to verify")
	}
	if _, ok := Verify(secret, code, now, step); ok {
		t.Fatal("replayed code must be rejected")
	}
	if _, ok := Verify(secret, "000000", now, 0); ok {
		t.Fatal("wrong code must be rejected")
	}
}
