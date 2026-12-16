//go:build !windows || !amd64

package main

import (
	"context"
	"errors"
)

func captureGemini(context.Context, *gemini) error {
	return errors.New("Gemini 实机采集需要 Windows 64 位（x64）和奥比中光驱动")
}
