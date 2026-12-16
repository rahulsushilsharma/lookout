//go:build !agysqlite

package main

func registerAgySQLFlag(*bool) {}

func newAgySQLiteSource(LiveConfig) sessionSource { return nil }
