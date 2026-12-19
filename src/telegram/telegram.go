package telegram

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/GMWalletApp/epusdt/internal/admingate"
	"github.com/GMWalletApp/epusdt/model/data"
	"github.com/GMWalletApp/epusdt/util/log"
	tb "gopkg.in/telebot.v3"
)

// bots is the single bot instance backing slash-command handlers
// (/start, WalletList, add-wallet dialog). Config is read from the
// settings table (system.telegram_bot_token + system.telegram_chat_id).
// Decoupled from notification_channels — that table drives push
// notifications only (via notify/dispatcher.go).
var (
	bots        *tb.Bot
	adminChatID atomic.Int64
	reloadMu    sync.Mutex
)

// BotStart connects the command bot when its system settings are configured.
func BotStart() {
	if err := reloadBot("bootstrap"); err != nil {
		log.Sugar.Errorf("[telegram] bot start failed: %v", err)
	}
}

// ReloadBotAsync applies the command bot credentials saved in system settings.
func ReloadBotAsync(reason string) {
	go func() {
		if err := reloadBot(reason); err != nil {
			log.Sugar.Errorf("[telegram] reload failed, reason=%s err=%v", reason, err)
		}
	}()
}

// loadCommandBotConfig reads the command-bot config from the settings
// table (system.telegram_bot_token + system.telegram_chat_id).
// Returns (nil, "", nil) when the keys are absent so the caller can
// log and return gracefully — bot stays disabled until settings are set.
func loadCommandBotConfig() (*botConfig, string, error) {
	botToken := strings.TrimSpace(data.GetSettingString("system.telegram_bot_token", ""))
	chatIDStr := strings.TrimSpace(data.GetSettingString("system.telegram_chat_id", ""))
	if botToken == "" || chatIDStr == "" {
		return nil, "", nil
	}
	chatID, err := strconv.ParseInt(chatIDStr, 10, 64)
	if err != nil {
		return nil, "", fmt.Errorf("invalid telegram chat_id in settings: %w", err)
	}
	return &botConfig{BotToken: botToken, ChatID: chatID}, "settings", nil
}

// botConfig holds the minimal fields needed to start the command bot.
type botConfig struct {
	BotToken string
	ChatID   int64
}

func reloadBot(reason string) error {
	reloadMu.Lock()
	defer reloadMu.Unlock()

	if bots != nil {
		bots.Stop()
		bots = nil
	}

	cfg, source, err := loadCommandBotConfig()
	if err != nil {
		return err
	}
	if cfg == nil {
		log.Sugar.Infof("[telegram] command bot credentials missing in settings; command bot disabled (reason=%s)", reason)
		return nil
	}
	adminChatID.Store(cfg.ChatID)

	botSetting := tb.Settings{
		Token:       cfg.BotToken,
		Poller:      &tb.LongPoller{Timeout: 50 * time.Second},
		Synchronous: true,
	}
	newBot, err := tb.NewBot(botSetting)
	if err != nil {
		return fmt.Errorf("new bot: %w", err)
	}
	if err = newBot.SetCommands(Cmds); err != nil {
		return fmt.Errorf("set commands: %w", err)
	}
	bots = newBot
	RegisterHandle()
	go bots.Start()

	log.Sugar.Infof("[telegram] command bot started, reason=%s, source=%s", reason, source)
	return nil
}

// RegisterHandle wires slash-command and text-message routes. Every
// handler, including inline-button callbacks registered later, must be
// wrapped with adminOnly.
func RegisterHandle() {
	if bots == nil {
		return
	}
	bots.Handle(START_CMD, adminOnly(WalletList))
	bots.Handle(LOGIN_CMD, adminOnly(SendAdminLoginLink))
	bots.Handle(tb.OnText, adminOnly(OnTextMessageHandle))
}

// SendAdminLoginLink replies with a one-time admin console entry link. Link
// previews stay disabled so Telegram never opens the link itself.
func SendAdminLoginLink(c tb.Context) error {
	if !admingate.Enabled() {
		return c.Send("后台登录门禁未开启（.env 中 admin_login_gate=false），可直接访问后台。")
	}
	link, err := admingate.IssueLink()
	if err != nil {
		log.Sugar.Errorf("[telegram] issue admin login link failed: %v", err)
		return c.Send("生成登录链接失败，请查看服务日志。")
	}
	message := fmt.Sprintf("后台一次性登录链接（%d 分钟内有效，只能使用一次）：\n%s\n\n打开后点击按钮进入，仍需输入管理员账号和密码。",
		int(admingate.TicketTTL.Minutes()), link)
	return c.Send(message, &tb.SendOptions{DisableWebPagePreview: true})
}

// adminOnly silently drops any update that is not sent by the configured
// admin in a private chat with the bot. Non-admins get no reply at all.
func adminOnly(next tb.HandlerFunc) tb.HandlerFunc {
	return func(c tb.Context) error {
		if !isAdminUpdate(c) {
			return nil
		}
		return next(c)
	}
}

// A private chat's ID equals the user's ID, so requiring both to match the
// admin ID rejects groups, channels and inline-message callbacks.
func isAdminUpdate(c tb.Context) bool {
	admin := adminChatID.Load()
	if admin == 0 {
		return false
	}
	sender, chat := c.Sender(), c.Chat()
	return sender != nil && chat != nil && sender.ID == admin && chat.ID == admin
}
