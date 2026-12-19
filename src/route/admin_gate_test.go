package route

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/GMWalletApp/epusdt/internal/admingate"
	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/labstack/echo/v4"
	"github.com/spf13/viper"
)

func setupGatedEnv(t *testing.T) *echo.Echo {
	t.Helper()
	e := setupTestEnv(t)
	if err := dao.Mdb.AutoMigrate(&mdb.AdminLoginTicket{}); err != nil {
		t.Fatal(err)
	}
	viper.Set("admin_login_gate", true)
	hash, _ := data.HashPassword(testAdminPassword)
	dao.Mdb.Create(&mdb.AdminUser{Username: testAdminUsername, PasswordHash: hash, Status: mdb.AdminUserStatusEnable})
	return e
}

func serve(e *echo.Echo, method, target string, cookie *http.Cookie, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if body != "" {
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func issueEntryPath(t *testing.T) string {
	t.Helper()
	link, err := admingate.IssueLink()
	if err != nil {
		t.Fatal(err)
	}
	i := strings.Index(link, admingate.EntryPathPrefix)
	if i < 0 {
		t.Fatalf("unexpected link %q", link)
	}
	return link[i:]
}

func TestAdminGateHidesConsoleWithoutEntryLink(t *testing.T) {
	e := setupGatedEnv(t)
	login := `{"username":"` + testAdminUsername + `","password":"` + testAdminPassword + `"}`

	for _, tc := range []struct{ method, target, body string }{
		{http.MethodPost, "/admin/api/v1/auth/login", login},
		{http.MethodGet, "/admin/api/v1/auth/init-password-hash", ""},
		{http.MethodGet, "/", ""},
		{http.MethodGet, "/sign-in", ""},
		{http.MethodGet, "/index.html", ""},
		{http.MethodGet, "/pay/..%2fadmin/api/v1/auth/init-password-hash", ""},
		{http.MethodGet, "/admin-entry/not-a-real-ticket", ""},
	} {
		if rec := serve(e, tc.method, tc.target, nil, tc.body); rec.Code != http.StatusNotFound {
			t.Errorf("%s %s = %d, want 404", tc.method, tc.target, rec.Code)
		}
	}
	if rec := serve(e, http.MethodGet, "/pay/check-status/unknown-trade", nil, ""); rec.Code == http.StatusNotFound {
		t.Fatal("public payment routes must stay reachable")
	}
	if rec := serve(e, http.MethodGet, "/admin/api/v1/auth/me", &http.Cookie{Name: "epusdt_admin_gate", Value: "1.forged.deadbeef"}, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("forged gate cookie must be rejected, got %d", rec.Code)
	}
}

func TestAdminGateOneTimeLinkGrantsAccess(t *testing.T) {
	e := setupGatedEnv(t)
	entry := issueEntryPath(t)

	for i := 0; i < 2; i++ {
		if rec := serve(e, http.MethodGet, entry, nil, ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `method="post"`) {
			t.Fatalf("entry page view %d: status=%d", i+1, rec.Code)
		}
	}

	rec := serve(e, http.MethodPost, entry, nil, "")
	if rec.Code != http.StatusSeeOther {
		t.Fatalf("redeem status=%d", rec.Code)
	}
	var gate *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == "epusdt_admin_gate" {
			gate = c
		}
	}
	if gate == nil || !gate.HttpOnly {
		t.Fatalf("expected an HttpOnly gate cookie, got %+v", rec.Result().Cookies())
	}

	if rec := serve(e, http.MethodPost, entry, nil, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("a redeemed link must not work twice, got %d", rec.Code)
	}
	if rec := serve(e, http.MethodGet, entry, nil, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("a redeemed link must not show the entry page, got %d", rec.Code)
	}

	login := `{"username":"` + testAdminUsername + `","password":"` + testAdminPassword + `"}`
	rec = serve(e, http.MethodPost, "/admin/api/v1/auth/login", gate, login)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"token"`) {
		t.Fatalf("login with gate cookie: status=%d body=%s", rec.Code, rec.Body.String())
	}
	wrong := `{"username":"` + testAdminUsername + `","password":"wrong-password"}`
	if rec := serve(e, http.MethodPost, "/admin/api/v1/auth/login", gate, wrong); strings.Contains(rec.Body.String(), `"token"`) {
		t.Fatal("the gate must not bypass the admin password")
	}
}

func TestAdminGateDisabledLeavesConsoleReachable(t *testing.T) {
	e := setupGatedEnv(t)
	viper.Set("admin_login_gate", false)
	if rec := serve(e, http.MethodGet, "/admin/api/v1/auth/init-password-hash", nil, ""); rec.Code == http.StatusNotFound {
		t.Fatal("with the gate disabled the admin API must stay reachable")
	}
	if rec := serve(e, http.MethodGet, issueEntryPath(t), nil, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("entry links must be inert while the gate is disabled, got %d", rec.Code)
	}
}
