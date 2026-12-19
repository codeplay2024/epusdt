package command

import (
	"fmt"

	"github.com/GMWalletApp/epusdt/config"
	"github.com/GMWalletApp/epusdt/internal/admingate"
	"github.com/GMWalletApp/epusdt/model/dao"
	appLog "github.com/GMWalletApp/epusdt/util/log"
	"github.com/spf13/cobra"
	"go.uber.org/zap"
)

var adminCmd = &cobra.Command{
	Use:   "admin",
	Short: "Admin console utilities",
}

var adminLoginLinkCmd = &cobra.Command{
	Use:   "login-link",
	Short: "Print a one-time admin console entry link (for admin_login_gate)",
	RunE: func(cmd *cobra.Command, args []string) error {
		config.Init()
		if appLog.Sugar == nil {
			appLog.Sugar = zap.NewNop().Sugar()
		}
		if err := dao.DBInit(); err != nil {
			return err
		}
		defer func() {
			if db, err := dao.Mdb.DB(); err == nil {
				_ = db.Close()
			}
		}()
		link, err := admingate.IssueLink()
		if err != nil {
			return err
		}
		out := cmd.OutOrStdout()
		if !admingate.Enabled() {
			fmt.Fprintln(out, "note: admin_login_gate is false, so the admin console is not gated")
		}
		_, err = fmt.Fprintf(out, "%s\nsingle use, valid for %d minutes\n", link, int(admingate.TicketTTL.Minutes()))
		return err
	},
}

func init() {
	adminCmd.AddCommand(adminLoginLinkCmd)
	rootCmd.AddCommand(adminCmd)
}
