package admin

import (
	"fmt"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func newTestLoginLimiter() (*loginLimiter, *fakeClock) {
	clock := &fakeClock{t: time.Unix(1_700_000_000, 0)}
	l := newLoginLimiter()
	l.now = clock.now
	return l, clock
}

func TestLoginLimiterLocksIPAfterRepeatedFailures(t *testing.T) {
	l, clock := newTestLoginLimiter()
	for i := 0; i < loginIPFailureLimit; i++ {
		if !l.Allowed("198.51.100.7", "admin") {
			t.Fatalf("attempt %d blocked too early", i+1)
		}
		l.Failed("198.51.100.7", "admin")
	}
	if l.Allowed("198.51.100.7", "admin") {
		t.Fatal("IP must be locked after reaching the failure limit")
	}
	if l.Allowed("198.51.100.7", "someone-else") {
		t.Fatal("an IP lock must apply to every username")
	}
	if !l.Allowed("203.0.113.9", "operator") {
		t.Fatal("other clients and usernames must not be affected")
	}
	clock.t = clock.t.Add(loginLockout)
	if !l.Allowed("198.51.100.7", "operator") {
		t.Fatal("the lock must expire after the lockout period")
	}
}

func TestLoginLimiterLocksUsernameAcrossIPs(t *testing.T) {
	l, _ := newTestLoginLimiter()
	for i := 0; i < loginUserFailureLimit; i++ {
		l.Failed(fmt.Sprintf("192.0.2.%d", i), " Admin ")
	}
	if l.Allowed("203.0.113.1", "admin") {
		t.Fatal("a username guessed from many IPs must be locked")
	}
}

func TestLoginLimiterSuccessClearsFailuresAndWindowExpires(t *testing.T) {
	l, clock := newTestLoginLimiter()
	for i := 0; i < loginIPFailureLimit-1; i++ {
		l.Failed("198.51.100.7", "admin")
	}
	l.Succeeded("198.51.100.7", "admin")
	l.Failed("198.51.100.7", "admin")
	if !l.Allowed("198.51.100.7", "admin") {
		t.Fatal("a successful login must reset the failure count")
	}

	for i := 0; i < loginIPFailureLimit-1; i++ {
		l.Failed("198.51.100.8", "admin")
	}
	clock.t = clock.t.Add(loginFailureWindow)
	l.Failed("198.51.100.8", "admin")
	if !l.Allowed("198.51.100.8", "admin") {
		t.Fatal("failures outside the window must not accumulate")
	}
}
