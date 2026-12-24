package term

import "errors"

var errUnsupported = errors.New("term is not supported on Windows yet; run it inside WSL2")

func Serve(root, home, rawURL string, dashPort int) error { return errUnsupported }

func Install(root, home, rawURL string, dashPort int) (string, error) { return "", errUnsupported }
