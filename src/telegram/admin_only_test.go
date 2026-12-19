package telegram

import (
	"testing"

	tb "gopkg.in/telebot.v3"
)

func TestAdminOnlyAcceptsOnlyAdminPrivateChat(t *testing.T) {
	const admin, stranger int64 = 1001, 2002
	previous := adminChatID.Load()
	adminChatID.Store(admin)
	defer adminChatID.Store(previous)

	message := func(sender, chat int64) *tb.Message {
		return &tb.Message{Sender: &tb.User{ID: sender}, Chat: &tb.Chat{ID: chat}}
	}
	cases := []struct {
		name   string
		update tb.Update
		want   bool
	}{
		{"admin private message", tb.Update{Message: message(admin, admin)}, true},
		{"admin private button", tb.Update{Callback: &tb.Callback{Sender: &tb.User{ID: admin}, Message: message(admin, admin)}}, true},
		{"stranger private message", tb.Update{Message: message(stranger, stranger)}, false},
		{"stranger presses button", tb.Update{Callback: &tb.Callback{Sender: &tb.User{ID: stranger}, Message: message(admin, admin)}}, false},
		{"admin inside a group", tb.Update{Message: message(admin, -100123)}, false},
		{"inline message callback", tb.Update{Callback: &tb.Callback{Sender: &tb.User{ID: admin}}}, false},
		{"no sender", tb.Update{Message: &tb.Message{Chat: &tb.Chat{ID: admin}}}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			handler := adminOnly(func(tb.Context) error { called = true; return nil })
			if err := handler((&tb.Bot{}).NewContext(tc.update)); err != nil {
				t.Fatal(err)
			}
			if called != tc.want {
				t.Fatalf("handler called = %v, want %v", called, tc.want)
			}
		})
	}
}

func TestAdminOnlyRejectsEverythingWithoutConfiguredAdmin(t *testing.T) {
	previous := adminChatID.Load()
	adminChatID.Store(0)
	defer adminChatID.Store(previous)

	called := false
	handler := adminOnly(func(tb.Context) error { called = true; return nil })
	update := tb.Update{Message: &tb.Message{Sender: &tb.User{ID: 0}, Chat: &tb.Chat{ID: 0}}}
	if err := handler((&tb.Bot{}).NewContext(update)); err != nil {
		t.Fatal(err)
	}
	if called {
		t.Fatal("handler must not run when no admin is configured")
	}
}
