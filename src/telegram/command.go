package telegram

import tb "gopkg.in/telebot.v3"

const (
	START_CMD = "/start"
	LOGIN_CMD = "/login"
)

var Cmds = []tb.Command{
	{
		Text:        START_CMD,
		Description: "开始",
	},
	{
		Text:        LOGIN_CMD,
		Description: "获取后台一次性登录链接",
	},
}
