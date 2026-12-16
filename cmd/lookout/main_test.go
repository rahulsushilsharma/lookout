package main

import "testing"

func TestDefaultRoot(t *testing.T) {
	t.Setenv("LOOKOUT_ROOT", "")
	t.Setenv("DASH_ROOT", "")
	if got := defaultRoot(); got != "" {
		t.Fatalf("empty env: got %q", got)
	}

	t.Setenv("DASH_ROOT", "/legacy")
	if got := defaultRoot(); got != "/legacy" {
		t.Fatalf("fallback env: got %q, want /legacy", got)
	}

	t.Setenv("LOOKOUT_ROOT", "/modern")
	if got := defaultRoot(); got != "/modern" {
		t.Fatalf("LOOKOUT_ROOT: got %q, want /modern", got)
	}
}
