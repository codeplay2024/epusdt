// Package admingate hides the admin console behind one-time entry links.
//
// When admin_login_gate=true, every request outside the public payment surface
// returns 404 unless the browser carries a session cookie. The cookie is only
// issued by redeeming a one-time link obtained from the Telegram bot (/login)
// or the `epusdt admin login-link` command. The admin password is still
// required after entering.
package admingate

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/model/data"
	luluHttp "github.com/GMWalletApp/epusdt/util/http"
	appjwt "github.com/GMWalletApp/epusdt/util/jwt"
	"github.com/labstack/echo/v4"
	"github.com/spf13/viper"
)

const (
	// EntryPathPrefix is the public route that redeems one-time links.
	EntryPathPrefix = "/admin-entry/"
	cookieName      = "epusdt_admin_gate"
	TicketTTL       = 5 * time.Minute
	sessionTTL      = 24 * time.Hour
)

var now = time.Now

// Enabled reports whether the admin console requires a one-time entry link.
func Enabled() bool {
	return viper.GetBool("admin_login_gate")
}

// IssueLink stores a new single-use ticket and returns its entry URL.
func IssueLink() (string, error) {
	base := strings.TrimRight(strings.TrimSpace(config.GetAppUri()), "/")
	if base == "" {
		return "", errors.New("app_uri is not configured")
	}
	token := rand.Text()
	if err := data.CreateAdminLoginTicket(hashToken(token), now().Add(TicketTTL)); err != nil {
		return "", err
	}
	return base + EntryPathPrefix + token, nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// The GET page only confirms the ticket so link previews and prefetchers
// cannot consume it; the button's POST redeems it.
const entryPage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Admin</title></head><body style="font-family:sans-serif;display:flex;justify-content:center;margin-top:20vh">
<form method="post"><button type="submit" style="font-size:18px;padding:12px 32px">进入后台 / Enter admin console</button></form>
</body></html>`

// EntryPage shows a confirmation button for a usable ticket.
func EntryPage(c echo.Context) error {
	noStore(c)
	if !Enabled() {
		return c.NoContent(http.StatusNotFound)
	}
	ok, err := data.AdminLoginTicketUsable(hashToken(c.Param("token")), now())
	if err != nil || !ok {
		return c.NoContent(http.StatusNotFound)
	}
	return c.HTML(http.StatusOK, entryPage)
}

// Redeem consumes the ticket, grants this browser a gate session and opens
// the admin console.
func Redeem(c echo.Context) error {
	noStore(c)
	if !Enabled() {
		return c.NoContent(http.StatusNotFound)
	}
	ok, err := data.RedeemAdminLoginTicket(hashToken(c.Param("token")), now())
	if err != nil || !ok {
		return c.NoContent(http.StatusNotFound)
	}
	expires := now().Add(sessionTTL)
	value, err := signSession(expires)
	if err != nil {
		return c.NoContent(http.StatusNotFound)
	}
	c.SetCookie(&http.Cookie{
		Name:     cookieName,
		Value:    value,
		Path:     "/",
		Expires:  expires,
		MaxAge:   int(sessionTTL.Seconds()),
		HttpOnly: true,
		Secure:   c.IsTLS() || strings.HasPrefix(strings.ToLower(config.GetAppUri()), "https://"),
		SameSite: http.SameSiteLaxMode,
	})
	return c.Redirect(http.StatusSeeOther, "/")
}

func noStore(c echo.Context) {
	c.Response().Header().Set("Cache-Control", "no-store")
	c.Response().Header().Set("Referrer-Policy", "no-referrer")
}

// Middleware returns 404 for everything outside the public payment surface
// unless the request carries a valid gate session.
func Middleware() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if !Enabled() || isPublic(c.Request()) || hasSession(c.Request()) {
				return next(c)
			}
			return c.NoContent(http.StatusNotFound)
		}
	}
}

// Encoded separators and dot segments never count as public, so a path that
// looks like a payment route cannot be routed to the admin API.
func isPublic(r *http.Request) bool {
	p := r.URL.Path
	raw := strings.ToLower(r.URL.RawPath)
	if strings.Contains(p, "..") || strings.Contains(p, "\\") || strings.Contains(raw, "%2f") || strings.Contains(raw, "%5c") {
		return false
	}
	return strings.HasPrefix(p, EntryPathPrefix) || luluHttp.IsPublicCashierPath(p)
}

func hasSession(r *http.Request) bool {
	cookie, err := r.Cookie(cookieName)
	return err == nil && verifySession(cookie.Value)
}

// A session value is "<unix expiry>.<nonce>.<hex HMAC>" keyed by the JWT
// secret, so rotating that secret also revokes every gate session.
func signSession(expires time.Time) (string, error) {
	payload := strconv.FormatInt(expires.Unix(), 10) + "." + rand.Text()
	mac, err := sessionMAC(payload)
	if err != nil {
		return "", err
	}
	return payload + "." + mac, nil
}

func verifySession(value string) bool {
	parts := strings.Split(value, ".")
	if len(parts) != 3 {
		return false
	}
	expiry, err := strconv.ParseInt(parts[0], 10, 64)
	current := now()
	if err != nil || current.Unix() >= expiry || time.Unix(expiry, 0).After(current.Add(sessionTTL+time.Minute)) {
		return false
	}
	expected, err := sessionMAC(parts[0] + "." + parts[1])
	return err == nil && hmac.Equal([]byte(expected), []byte(parts[2]))
}

func sessionMAC(payload string) (string, error) {
	secret, err := appjwt.EnsureSecret()
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("admin-gate|" + payload))
	return hex.EncodeToString(mac.Sum(nil)), nil
}
