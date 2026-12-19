package admin

import (
	"strings"
	"sync"
	"time"
)

const (
	loginIPFailureLimit   = 10
	loginUserFailureLimit = 20
	loginFailureWindow    = 15 * time.Minute
	loginLockout          = 15 * time.Minute
	loginTrackedKeysLimit = 10000
)

// loginLimiter throttles password guessing per client IP and, across IPs,
// per username. Callers check Allowed before verifying the password so a
// locked client learns nothing about the credentials it submits.
type loginLimiter struct {
	mu    sync.Mutex
	now   func() time.Time
	ips   map[string]*loginWindow
	users map[string]*loginWindow
}

type loginWindow struct {
	start       time.Time
	failures    int
	lockedUntil time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{now: time.Now, ips: map[string]*loginWindow{}, users: map[string]*loginWindow{}}
}

var adminLoginLimiter = newLoginLimiter()

// ResetLoginLimiterForTest clears all throttling state between tests.
func ResetLoginLimiterForTest() {
	adminLoginLimiter = newLoginLimiter()
}

func normalizeLoginUser(username string) string {
	return strings.ToLower(strings.TrimSpace(username))
}

func (l *loginLimiter) Allowed(ip, username string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	return !locked(l.ips[ip], now) && !locked(l.users[normalizeLoginUser(username)], now)
}

func (l *loginLimiter) Failed(ip, username string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.record(l.ips, ip, loginIPFailureLimit, now)
	l.record(l.users, normalizeLoginUser(username), loginUserFailureLimit, now)
}

func (l *loginLimiter) Succeeded(ip, username string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.ips, ip)
	delete(l.users, normalizeLoginUser(username))
}

func locked(w *loginWindow, now time.Time) bool {
	return w != nil && now.Before(w.lockedUntil)
}

func (l *loginLimiter) record(windows map[string]*loginWindow, key string, limit int, now time.Time) {
	w := windows[key]
	if w == nil {
		if len(windows) >= loginTrackedKeysLimit {
			pruneLoginWindows(windows, now)
		}
		if len(windows) >= loginTrackedKeysLimit {
			return
		}
		w = &loginWindow{start: now}
		windows[key] = w
	}
	if now.Sub(w.start) >= loginFailureWindow {
		w.start, w.failures = now, 0
	}
	w.failures++
	if w.failures >= limit {
		w.lockedUntil = now.Add(loginLockout)
		w.start, w.failures = now, 0
	}
}

func pruneLoginWindows(windows map[string]*loginWindow, now time.Time) {
	for key, w := range windows {
		if !locked(w, now) && now.Sub(w.start) >= loginFailureWindow {
			delete(windows, key)
		}
	}
}
