package main

import (
	"asher.space/auth/ai"
	"asher.space/auth/content"
	"asher.space/auth/public"
	"context"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func main() {
	path := os.Getenv("AUTH_CONFIG")
	if path == "" {
		path = "/run/auth/config.json"
	}
	c, err := loadCredentials(path)
	if err != nil {
		log.Fatal("authentication configuration is unavailable or invalid")
	}
	address := os.Getenv("AUTH_LISTEN")
	if address == "" {
		address = ":9090"
	}
	dataRoot := os.Getenv("AUTH_DATA_DIR")
	if dataRoot == "" {
		dataRoot = "/data/content"
	}
	store, err := content.NewStore(dataRoot)
	if err != nil {
		log.Fatal("document storage is unavailable; service refused to start")
	}
	handler := newAuthServer(c)
	// Accounts live beside the content so the same backups cover them. On first
	// start the legacy single-account verifier becomes the first administrator.
	users, err := openUserStore(filepath.Join(dataRoot, "accounts", "users.json"), c)
	if err != nil {
		log.Fatalf("account storage is unavailable: %v", err)
	}
	handler.users = users
	handler.openSessions(filepath.Join(dataRoot, "accounts", "sessions.json"))
	handler.api = content.NewHandler(store)
	aiConfig, aiEnabled, err := ai.ConfigFromEnv()
	if err != nil {
		log.Fatalf("AI configuration is invalid: %v", err)
	}
	if aiEnabled {
		engine := ai.NewEngine(aiConfig, store, filepath.Join(dataRoot, "ai"))
		go engine.Run(context.Background())
		handler.ai = ai.NewHandler(engine)
		log.Print("AI features enabled for published content")
	} else {
		handler.ai = ai.Disabled()
	}
	usage := store.Usage()
	directory := &directoryAPI{store: store, usage: usage, off: switchedOff(os.Getenv("FEATURES_OFF"))}
	store.Shelf = directory.shelf
	handler.field = http.HandlerFunc(store.FieldHTTP)
	handler.directory = directory
	handler.meter = store.Meter()
	machine := newMachine(dataRoot)
	go machine.run()
	handler.board = &boardAPI{server: handler, store: store, directory: directory, machine: machine}
	if os.Getenv("PUBLIC_SITE") != "off" {
		site := public.New(store, public.Site{
			Origin: c.origin, Title: os.Getenv("PUBLIC_SITE_TITLE"),
			Description: os.Getenv("PUBLIC_SITE_DESCRIPTION"), Author: os.Getenv("PUBLIC_SITE_AUTHOR"),
			Off: switchedOff(os.Getenv("FEATURES_OFF")),
		})
		site.Count(usage)
		handler.public = site
		go site.Warm()
	}
	server := &http.Server{Addr: address, Handler: handler, ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 180 * time.Second, WriteTimeout: 180 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8192}
	log.Print("private document and session service ready")
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal("session service stopped")
	}
}

// switchedOff reads FEATURES_OFF, for example "trails,field". A feature that
// misbehaves can be stopped on its own while everything else stays online.
func switchedOff(list string) func(string) bool {
	off := map[string]bool{}
	for _, name := range strings.Split(list, ",") {
		off[strings.TrimSpace(name)] = true
	}
	return func(name string) bool { return off[name] }
}
