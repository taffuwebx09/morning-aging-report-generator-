// PST Pulse's console-free Windows GUI bootstrapper and daily launcher.
// Build with GOOS=windows GOARCH=amd64 go build -ldflags "-H=windowsgui".
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

//go:embed payload.zip
var payload []byte

const website = "https://morning-aging-report-generator.vercel.app/"
const api = "http://127.0.0.1:47831"
const noWindow = 0x08000000

var errSetupReported = errors.New("setup already reported the error")

var user32 = syscall.NewLazyDLL("user32.dll")
var kernel32 = syscall.NewLazyDLL("kernel32.dll")
var shell32 = syscall.NewLazyDLL("shell32.dll")
var client = &http.Client{Timeout: 1500 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}

func ptr(s string) *uint16 { v, _ := syscall.UTF16PtrFromString(s); return v }
func message(s string, flags uintptr) uintptr {
	n, _, _ := user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(ptr(s))), uintptr(unsafe.Pointer(ptr("PST Pulse"))), flags)
	return n
}
func browser() error {
	n, _, _ := shell32.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(ptr("open"))), uintptr(unsafe.Pointer(ptr(website))), 0, 0, 1)
	if n <= 32 {
		return fmt.Errorf("Could not open the default browser. Open %s manually.", website)
	}
	return nil
}
func baseDir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "MorningAging") }
func keyFile() string {
	return filepath.Join(os.Getenv("USERPROFILE"), ".morning-aging-report-processor", "token")
}
func readKey() (string, error) {
	b, e := os.ReadFile(keyFile())
	if e != nil {
		return "", e
	}
	k := strings.TrimSpace(string(b))
	if len(k) != 64 {
		return "", fmt.Errorf("Invalid local processor key")
	}
	return k, nil
}
func health() (bool, string) {
	res, e := client.Get(api + "/api/health")
	if e != nil {
		return false, ""
	}
	defer res.Body.Close()
	var result struct {
		Ok      bool
		Version string
		Product string
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 8192)).Decode(&result) != nil || !result.Ok {
		return true, ""
	}
	// Prior versions lacked the product marker: the private key must still verify.
	if result.Product != "" && result.Product != "pst-pulse" {
		return true, ""
	}
	return true, result.Version
}
func verify() bool {
	key, e := readKey()
	if e != nil {
		return false
	}
	req, _ := http.NewRequest("GET", api+"/api/verify", nil)
	req.Header.Set("X-Processor-Token", key)
	r, e := client.Do(req)
	if e != nil {
		return false
	}
	defer r.Body.Close()
	return r.StatusCode == 200
}
func lock() (func(), error) {
	runtime.LockOSThread()
	h, _, _ := kernel32.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(ptr("Local\\PSTPulseStartup"))))
	if h == 0 {
		runtime.UnlockOSThread()
		return nil, fmt.Errorf("Cannot create startup lock")
	}
	n, _, _ := kernel32.NewProc("WaitForSingleObject").Call(h, 30000)
	if n != 0 && n != 0x80 {
		kernel32.NewProc("CloseHandle").Call(h)
		runtime.UnlockOSThread()
		return nil, fmt.Errorf("PST Pulse is already starting. Try again in a moment.")
	}
	return func() {
		kernel32.NewProc("ReleaseMutex").Call(h)
		kernel32.NewProc("CloseHandle").Call(h)
		runtime.UnlockOSThread()
	}, nil
}
func hidden(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow}
}
func ensureProcessor() error {
	release, e := lock()
	if e != nil {
		return e
	}
	defer release()
	if exists, v := health(); exists {
		if v != "" && verify() {
			return nil
		}
		return fmt.Errorf("Port 47831 is already occupied by an unverified process. Close the other process or contact support.")
	}
	root := baseDir()
	node := filepath.Join(root, "runtime", "node.exe")
	processor := filepath.Join(root, "processor")
	if _, e := os.Stat(node); e != nil {
		return fmt.Errorf("Local runtime missing. Download PST Pulse Setup from Tools and run it again.")
	}
	if _, e := os.Stat(filepath.Join(processor, "server.js")); e != nil {
		return fmt.Errorf("Local processor missing. Run PST Pulse Setup again.")
	}
	logdir := filepath.Join(root, "logs")
	if e := os.MkdirAll(logdir, 0700); e != nil {
		return e
	}
	logpath := filepath.Join(logdir, "processor.log")
	if st, e := os.Stat(logpath); e == nil && st.Size() > 5*1024*1024 {
		_ = os.Remove(logpath + ".old")
		_ = os.Rename(logpath, logpath+".old")
	}
	log, e := os.OpenFile(logpath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if e != nil {
		return e
	}
	defer log.Close()
	cmd := exec.Command(node, filepath.Join(processor, "server.js"))
	cmd.Dir = processor
	cmd.Stdout = log
	cmd.Stderr = log
	hidden(cmd)
	if e = cmd.Start(); e != nil {
		return fmt.Errorf("Could not start local processor: %w", e)
	}
	for i := 0; i < 60; i++ {
		if exists, v := health(); exists && v != "" && verify() {
			_ = cmd.Process.Release()
			return nil
		}
		time.Sleep(400 * time.Millisecond)
	}
	_ = cmd.Process.Release()
	return fmt.Errorf("Processor did not become ready. See %s for details.", logpath)
}
func copyKey() error {
	key, e := readKey()
	if e != nil {
		return e
	}
	if message("Copy the private processor key to your clipboard? Paste it into the PST Pulse website's Processor Offline / Connect Processor panel. Do not share this key.", 0x21) != 1 {
		return nil
	}
	data, _ := syscall.UTF16FromString(key)
	h, _, _ := kernel32.NewProc("GlobalAlloc").Call(0x2, uintptr(len(data)*2))
	if h == 0 {
		return fmt.Errorf("Could not allocate clipboard memory")
	}
	p, _, _ := kernel32.NewProc("GlobalLock").Call(h)
	if p == 0 {
		kernel32.NewProc("GlobalFree").Call(h)
		return fmt.Errorf("Could not access clipboard memory")
	}
	copy(unsafe.Slice((*uint16)(unsafe.Pointer(p)), len(data)), data)
	kernel32.NewProc("GlobalUnlock").Call(h)
	owner, _, _ := user32.NewProc("GetDesktopWindow").Call()
	open, _, _ := user32.NewProc("OpenClipboard").Call(owner)
	if open == 0 {
		kernel32.NewProc("GlobalFree").Call(h)
		return fmt.Errorf("Clipboard is busy. Try again.")
	}
	defer user32.NewProc("CloseClipboard").Call()
	user32.NewProc("EmptyClipboard").Call()
	result, _, _ := user32.NewProc("SetClipboardData").Call(13, h)
	if result == 0 {
		kernel32.NewProc("GlobalFree").Call(h)
		return fmt.Errorf("Could not copy the key")
	}
	return nil
}
func setup(unattended bool) error {
	dir, e := os.MkdirTemp("", "PSTPulseSetup-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(dir)
	z, e := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if e != nil {
		return e
	}
	for _, f := range z.File {
		name := filepath.Clean(filepath.FromSlash(f.Name))
		if filepath.IsAbs(name) || name == ".." || strings.HasPrefix(name, ".."+string(os.PathSeparator)) {
			return fmt.Errorf("Invalid installer archive")
		}
		dest := filepath.Join(dir, name)
		if f.FileInfo().IsDir() {
			continue
		}
		if e = os.MkdirAll(filepath.Dir(dest), 0700); e != nil {
			return e
		}
		r, e := f.Open()
		if e != nil {
			return e
		}
		w, e := os.Create(dest)
		if e != nil {
			r.Close()
			return e
		}
		_, e = io.Copy(w, r)
		w.Close()
		r.Close()
		if e != nil {
			return e
		}
	}
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	ps := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	args := []string{"-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", filepath.Join(dir, "desktop-installer", "Setup.ps1")}
	if unattended {
		args = append(args, "-Unattended")
	}
	cmd := exec.Command(ps, args...)
	cmd.Env = append(os.Environ(), "PST_SETUP_EXE="+exe)
	hidden(cmd)
	if e = cmd.Run(); e != nil {
		if _, ok := e.(*exec.ExitError); ok {
			return errSetupReported
		}
		return fmt.Errorf("Could not start Windows setup: %w", e)
	}
	return nil
}
func main() {
	var err error
	args := strings.Join(os.Args[1:], " ")
	switch {
	case args == "--self-test":
		// Noninteractive archive smoke test, used in the Windows CI runner.
		z, e := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
		if e != nil || len(z.File) != 4 {
			os.Exit(2)
		}
		os.Exit(0)
	case args == "--install-unattended":
		err = setup(true)
		if err != nil {
			os.Exit(1)
		}
	case strings.Contains(args, "--launch") || strings.Contains(args, "--key"):
		err = ensureProcessor()
		if err == nil && !strings.Contains(args, "--no-browser") {
			err = browser()
		}
		if err == nil && strings.Contains(args, "--key") {
			err = copyKey()
		}
	default:
		err = setup(false)
	}
	if err != nil {
		if !errors.Is(err, errSetupReported) {
			message(err.Error(), 0x10)
		}
		os.Exit(1)
	}
}
