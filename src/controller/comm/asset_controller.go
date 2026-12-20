package comm

import (
	"github.com/GMWalletApp/epusdt/middleware"
	"github.com/GMWalletApp/epusdt/model/mdb"
	"github.com/GMWalletApp/epusdt/util/constant"
	"github.com/labstack/echo/v4"
)

// ListMerchantAssets returns the networks and tokens enabled for the signed PID.
func (c *BaseCommController) ListMerchantAssets(ctx echo.Context) error {
	key, _ := ctx.Get(middleware.ApiKeyRowKey).(*mdb.ApiKey)
	if key == nil || key.ID == 0 {
		return c.FailJson(ctx, constant.SignatureErr)
	}
	supports, err := buildSupportedAssets(nil, key.ID)
	if err != nil {
		return c.FailJson(ctx, err)
	}
	return c.SucJson(ctx, map[string]interface{}{
		"pid":              key.Pid,
		"asset_scope":      key.AssetScope,
		"supported_assets": supports,
	})
}
