package admingate

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/GMWalletApp/epusdt/internal/testutil"
	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
)

func withClock(t *testing.T) *time.Time {
	t.Helper()
	current := time.Unix(1_800_000_000, 0)
	previous := now
	now = func() time.Time { return current }
	t.Cleanup(func() { now = previous })
	return &current
}

func setup(t *testing.T) {
	t.Helper()
	cleanup := testutil.SetupTestDatabases(t)
	t.Cleanup(cleanup)
	if err := dao.Mdb.AutoMigrate(&mdb.AdminLoginTicket{}); err != nil {
		t.Fatal(err)
	}
}

func TestSessionExpiresAndRejectsTampering(t *testing.T) {
	setup(t)
	clock := withClock(t)

	value, err := signSession(clock.Add(sessionTTL))
	if err != nil {
		t.Fatal(err)
	}
	if !verifySession(value) {
		t.Fatal("fresh session must verify")
	}
	parts := strings.Split(value, ".")
	if verifySession(parts[0] + "." + parts[1] + "." + strings.Repeat("0", len(parts[2]))) {
		t.Fatal("a session with a wrong MAC must be rejected")
	}

	farFuture := strconv.FormatInt(clock.Add(30*24*time.Hour).Unix(), 10) + ".nonce"
	mac, err := sessionMAC(farFuture)
	if err != nil {
		t.Fatal(err)
	}
	if verifySession(farFuture + "." + mac) {
		t.Fatal("a session longer than the maximum lifetime must be rejected")
	}

	*clock = clock.Add(sessionTTL)
	if verifySession(value) {
		t.Fatal("an expired session must be rejected")
	}
}

func TestTicketExpiresUnused(t *testing.T) {
	setup(t)
	clock := withClock(t)

	link, err := IssueLink()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(link, "https://example.com"+EntryPathPrefix) {
		t.Fatalf("link %q must use app_uri", link)
	}
	hash := hashToken(strings.TrimPrefix(link, "https://example.com"+EntryPathPrefix))

	*clock = clock.Add(TicketTTL)
	if ok, err := data.AdminLoginTicketUsable(hash, *clock); err != nil || ok {
		t.Fatalf("expired ticket usable=%v err=%v", ok, err)
	}
	if ok, err := data.RedeemAdminLoginTicket(hash, *clock); err != nil || ok {
		t.Fatalf("expired ticket redeemed=%v err=%v", ok, err)
	}
}
