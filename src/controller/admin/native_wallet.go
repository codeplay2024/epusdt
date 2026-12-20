package admin

import (
	"errors"
	"github.com/GMWalletApp/epusdt/internal/nativecheck"
	"github.com/GMWalletApp/epusdt/model/data"
	"net/http"
	"strconv"
	"strings"

	"github.com/GMWalletApp/epusdt/model/dao"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/model/service"
	"github.com/GMWalletApp/epusdt/util/constant"
	"github.com/labstack/echo/v4"
)

func (c *BaseAdminController) NativeWindows(ctx echo.Context) error {
	ctx.Response().Header().Set("Cache-Control", "no-store")
	if ctx.Request().Method == http.MethodPost {
		var w service.NativeWindows
		if ctx.Bind(&w) != nil || service.SaveWindows(w) != nil {
			return c.FailJson(ctx, constant.ParamsMarshalErr)
		}
	}
	w, err := service.ReadWindows()
	if err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, w)
}
func (c *BaseAdminController) ManagedWallet(ctx echo.Context) error {
	symbol := ctx.Param("symbol")
	ctx.Response().Header().Set("Cache-Control", "no-store")
	if ctx.Request().Method == http.MethodPost {
		if err := service.WalletCommand(symbol, ctx.Param("action")); err != nil {
			return c.FailJson(ctx, constant.ParamsMarshalErr)
		}
	}
	return c.SucJson(ctx, service.ReadWalletHealth(symbol))
}
func (c *BaseAdminController) WalletConfig(ctx echo.Context) error {
	o, err := service.WalletOptions(ctx.Param("symbol"))
	if err != nil {
		return c.FailJson(ctx, err)
	}
	ctx.Response().Header().Set("Cache-Control", "no-store")
	return c.SucJson(ctx, echo.Map{"managed": service.ReadWalletHealth(ctx.Param("symbol")).Managed, "endpoint": o.Endpoint, "user": o.User, "account": o.Account, "configured": o.Password != ""})
}
func (c *BaseAdminController) SaveWalletConfig(ctx echo.Context) error {
	var in service.WalletSettings
	if ctx.Bind(&in) != nil {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if err := service.SaveWalletOptions(ctx.Request().Context(), ctx.Param("symbol"), in); err != nil {
		if errors.Is(err, service.ErrWalletBusy) {
			return ctx.JSON(http.StatusConflict, echo.Map{"error": "存在未过期的待付款订单，请等订单结束后再更换钱包。"})
		}
		return ctx.JSON(http.StatusBadRequest, echo.Map{"error": "保存失败。请核对回环地址、钱包 RPC 账号密码、账户索引和服务状态。"})
	}
	return c.SucJson(ctx, true)
}
func (c *BaseAdminController) AddWalletSource(ctx echo.Context) error {
	var input struct {
		Remark string `json:"remark"`
	}
	network := map[string]string{"LTC": mdb.NetworkLitecoin, "XMR": mdb.NetworkMonero}[ctx.Param("symbol")]
	if network == "" || ctx.Bind(&input) != nil || len(input.Remark) > 200 || strings.TrimSpace(input.Remark) == "" {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	wallet := mdb.WalletAddress{Network: network, Source: mdb.WalletSourceRPC, Address: "RPC-" + ctx.Param("symbol") + "-" + service.GenerateCode(), Remark: strings.TrimSpace(input.Remark), Status: mdb.TokenStatusDisable}
	if err := dao.Mdb.Create(&wallet).Error; err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, wallet)
}

func (c *BaseAdminController) QuotePlaces(ctx echo.Context) error {
	symbol := ctx.Param("symbol")
	if nativecheck.MaxPlaces(symbol) < 0 {
		return c.FailJson(ctx, constant.ParamsMarshalErr)
	}
	if ctx.Request().Method == http.MethodPost {
		var body struct {
			Places *int `json:"places"`
		}
		if ctx.Bind(&body) != nil || body.Places == nil || !nativecheck.ValidPlaces(symbol, *body.Places) {
			return c.FailJson(ctx, constant.ParamsMarshalErr)
		}
		if err := data.SetSetting(mdb.SettingGroupRate, "native.quote."+symbol, strconv.Itoa(*body.Places), mdb.SettingTypeInt); err != nil {
			return c.FailJson(ctx, err)
		}
	}
	return c.SucJson(ctx, echo.Map{"places": service.NativeQuotePlaces(symbol), "maximum": nativecheck.MaxPlaces(symbol)})
}
