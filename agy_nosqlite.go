//go:build !agysqlite

package main

import "context"

type agyState struct{}

func registerAgySQLFlag(*bool) {}

func (l *Live) pollAgySQL(*pollBatch) {}

func (l *Live) agyProjectFromDB(*Session, string) {}

// WatchAgy is a no-op unless built with -tags agysqlite.
func (l *Live) WatchAgy(context.Context) <-chan struct{} { return nil }
