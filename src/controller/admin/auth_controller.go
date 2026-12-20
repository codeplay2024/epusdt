package admin

import (
	"strings"

	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/util/constant"
	appjwt "github.com/GMWalletApp/epusdt/util/jwt"
	"github.com/labstack/echo/v4"
)

// LoginRequest is the payload for admin login.
type LoginRequest struct {
	Username string `json:"username" validate:"required" example:"admin"`
	Password string `json:"password" validate:"required" example:"password123"`
}

// LoginResponse is the response for a successful login.
type LoginResponse struct {
	Token       string `json:"token,omitempty" example:"eyJhbGciOiJIUzI1NiIs..."`
	Username    string `json:"username,omitempty" example:"admin"`
	UserID      uint64 `json:"user_id,omitempty" example:"1"`
	NeedTotp    bool   `json:"need_totp,omitempty" example:"true"`
	LoginTicket string `json:"login_ticket,omitempty"`
}

type LoginTotpRequest struct {
	LoginTicket string `json:"login_ticket" validate:"required"`
	Code        string `json:"code" validate:"required"`
}

type TotpPasswordRequest struct {
	Password string `json:"password" validate:"required"`
}

type TotpCodeRequest struct {
	Code string `json:"code" validate:"required"`
}

type TotpDisableRequest struct {
	Password string `json:"password" validate:"required"`
	Code     string `json:"code" validate:"required"`
}

// ChangePasswordRequest is the payload for changing admin password.
type ChangePasswordRequest struct {
	OldPassword string `json:"old_password" validate:"required" example:"old_pass"`
	NewPassword string `json:"new_password" validate:"required|minLen:6" example:"new_pass123"`
}

// MeResponse wraps AdminUser with a default-password flag.
type MeResponse struct {
	mdb.AdminUser
	PasswordIsDefault bool `json:"password_is_default" example:"true"`
}

// Login verifies credentials, stamps last_login_at, returns a signed JWT.
// @Summary      Admin login
// @Description  Verify credentials and return a signed JWT token
// @Tags         Admin Auth
// @Accept       json
// @Produce      json
// @Param        request body admin.LoginRequest true "Login credentials"
// @Success      200 {object} response.ApiResponse{data=admin.LoginResponse}
// @Failure      400 {object} response.ApiResponse
// @Router       /admin/api/v1/auth/login [post]
func (c *BaseAdminController) Login(ctx echo.Context) error {
	req := new(LoginRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	clientIP := ctx.RealIP()
	if !adminLoginLimiter.Allowed(clientIP, req.Username) {
		return c.FailJson(ctx, constant.AdminLoginThrottledErr)
	}
	user, err := data.GetAdminUserByUsername(req.Username)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	if user.ID == 0 || !data.VerifyPassword(user.PasswordHash, req.Password) {
		adminLoginLimiter.Failed(clientIP, req.Username)
		return c.FailJson(ctx, constant.AdminInvalidCredentialErr)
	}
	if user.Status != mdb.AdminUserStatusEnable {
		return c.FailJson(ctx, constant.AdminUserDisabledErr)
	}
	if user.TotpEnabled {
		ticket, ticketErr := data.IssueAdminTotpTicket(user.ID)
		if ticketErr != nil {
			return c.FailJson(ctx, ticketErr)
		}
		return c.SucJson(ctx, LoginResponse{NeedTotp: true, LoginTicket: ticket})
	}
	adminLoginLimiter.Succeeded(clientIP, req.Username)
	return c.finishLogin(ctx, user)
}

func (c *BaseAdminController) finishLogin(ctx echo.Context, user *mdb.AdminUser) error {
	token, err := appjwt.Sign(user.ID, user.Username, user.SessionVersion)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	if err = data.TouchAdminUserLastLogin(user.ID); err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, LoginResponse{
		Token:    token,
		Username: user.Username,
		UserID:   user.ID,
	})
}

// LoginTotp completes login after a correct password when TOTP is enabled.
func (c *BaseAdminController) LoginTotp(ctx echo.Context) error {
	req := new(LoginTotpRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	clientIP := ctx.RealIP()
	ticket, user, err := data.LookupAdminTotpTicket(req.LoginTicket)
	if err != nil {
		return c.FailJson(ctx, constant.AdminTotpTicketErr)
	}
	if !adminLoginLimiter.Allowed(clientIP, user.Username) {
		return c.FailJson(ctx, constant.AdminLoginThrottledErr)
	}
	if user.Status != mdb.AdminUserStatusEnable {
		return c.FailJson(ctx, constant.AdminUserDisabledErr)
	}
	if err := data.VerifyAdminTotp(user, strings.TrimSpace(req.Code)); err != nil {
		adminLoginLimiter.Failed(clientIP, user.Username)
		return c.FailJson(ctx, constant.AdminTotpInvalidErr)
	}
	if err := data.ConsumeAdminTotpTicket(ticket.ID); err != nil {
		return c.FailJson(ctx, constant.AdminTotpTicketErr)
	}
	adminLoginLimiter.Succeeded(clientIP, user.Username)
	return c.finishLogin(ctx, user)
}

func (c *BaseAdminController) BeginTotpSetup(ctx echo.Context) error {
	user, err := c.currentAdmin(ctx)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	req := new(TotpPasswordRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	if !data.VerifyPassword(user.PasswordHash, req.Password) {
		return c.FailJson(ctx, constant.AdminOldPasswordErr)
	}
	if user.TotpEnabled {
		return c.FailJson(ctx, constant.AdminTotpEnabledErr)
	}
	secret, otpauth, err := data.BeginAdminTotpSetup(user)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, map[string]string{"secret": secret, "otpauth_url": otpauth})
}

func (c *BaseAdminController) EnableTotp(ctx echo.Context) error {
	user, err := c.currentAdmin(ctx)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	req := new(TotpCodeRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	if user.TotpEnabled {
		return c.FailJson(ctx, constant.AdminTotpEnabledErr)
	}
	if strings.TrimSpace(user.TotpPending) == "" {
		return c.FailJson(ctx, constant.AdminTotpSetupRequiredErr)
	}
	if err := data.ConfirmAdminTotpSetup(user, strings.TrimSpace(req.Code)); err != nil {
		return c.FailJson(ctx, constant.AdminTotpInvalidErr)
	}
	return c.SucJson(ctx, nil)
}

func (c *BaseAdminController) DisableTotp(ctx echo.Context) error {
	user, err := c.currentAdmin(ctx)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	req := new(TotpDisableRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	if !user.TotpEnabled {
		return c.FailJson(ctx, constant.AdminTotpDisabledErr)
	}
	if !data.VerifyPassword(user.PasswordHash, req.Password) {
		return c.FailJson(ctx, constant.AdminOldPasswordErr)
	}
	if err := data.VerifyAdminTotp(user, strings.TrimSpace(req.Code)); err != nil {
		return c.FailJson(ctx, constant.AdminTotpInvalidErr)
	}
	if err := data.DisableAdminTotp(user.ID); err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, nil)
}

func (c *BaseAdminController) currentAdmin(ctx echo.Context) (*mdb.AdminUser, error) {
	uid := currentAdminUserID(ctx)
	if uid == 0 {
		return nil, constant.AdminUnauthorizedErr
	}
	user, err := data.GetAdminUserByID(uid)
	if err != nil {
		return nil, err
	}
	if user.ID == 0 {
		return nil, constant.AdminUserNotFoundErr
	}
	return user, nil
}

// GetInitialPasswordHash returns the initial-password fingerprint so the
// frontend can warn until the password is changed.
// @Summary      Get initial admin password hash
// @Description  Returns the initial password hash and password-changed flag.
// @Tags         Admin Auth
// @Produce      json
// @Success      200 {object} response.ApiResponse{data=data.InitialAdminPasswordHashInfo}
// @Failure      400 {object} response.ApiResponse
// @Router       /admin/api/v1/auth/init-password-hash [get]
func (c *BaseAdminController) GetInitialPasswordHash(ctx echo.Context) error {
	info, err := data.GetInitialAdminPasswordHashInfo()
	if err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, info)
}

// Logout is a no-op stub — tokens are stateless and the frontend
// discards them. Kept for API symmetry with the documented spec.
// @Summary      Admin logout
// @Description  Logout (no-op, frontend discards token)
// @Tags         Admin Auth
// @Security     AdminJWT
// @Produce      json
// @Success      200 {object} response.ApiResponse
// @Router       /admin/api/v1/auth/logout [post]
func (c *BaseAdminController) Logout(ctx echo.Context) error {
	return c.SucJson(ctx, nil)
}

// Me returns the currently authenticated admin user profile.
// @Summary      Get current admin profile
// @Description  Returns the currently authenticated admin user
// @Tags         Admin Auth
// @Security     AdminJWT
// @Produce      json
// @Success      200 {object} response.ApiResponse{data=admin.MeResponse}
// @Failure      400 {object} response.ApiResponse
// @Router       /admin/api/v1/auth/me [get]
func (c *BaseAdminController) Me(ctx echo.Context) error {
	uid := currentAdminUserID(ctx)
	if uid == 0 {
		return c.FailJson(ctx, constant.AdminUnauthorizedErr)
	}
	user, err := data.GetAdminUserByID(uid)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	if user.ID == 0 {
		return c.FailJson(ctx, constant.AdminUserNotFoundErr)
	}
	// Warn the frontend when the operator hasn't changed the seeded
	// initial password.
	isDefault := data.IsUsingInitialAdminPassword()
	return c.SucJson(ctx, MeResponse{
		AdminUser:         *user,
		PasswordIsDefault: isDefault,
	})
}

// ChangePassword requires the old password, updates to the new one.
// @Summary      Change admin password
// @Description  Change the current admin user's password
// @Tags         Admin Auth
// @Security     AdminJWT
// @Accept       json
// @Produce      json
// @Param        request body admin.ChangePasswordRequest true "Password payload"
// @Success      200 {object} response.ApiResponse
// @Failure      400 {object} response.ApiResponse
// @Router       /admin/api/v1/auth/password [post]
func (c *BaseAdminController) ChangePassword(ctx echo.Context) error {
	uid := currentAdminUserID(ctx)
	if uid == 0 {
		return c.FailJson(ctx, constant.AdminUnauthorizedErr)
	}
	req := new(ChangePasswordRequest)
	if err := ctx.Bind(req); err != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := c.ValidateStruct(ctx, req); err != nil {
		return c.FailJson(ctx, err)
	}
	user, err := data.GetAdminUserByID(uid)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	if user.ID == 0 || !data.VerifyPassword(user.PasswordHash, req.OldPassword) {
		return c.FailJson(ctx, constant.AdminOldPasswordErr)
	}
	if err := data.UpdateAdminUserPassword(uid, req.NewPassword); err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, nil)
}
