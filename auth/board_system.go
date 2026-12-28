package main

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// machine reads how the server itself is doing. What a system does not tell
// stays -1, and the board says so instead of drawing a zero.
type machine struct {
	root    string // of the data, for the disk it lies on
	started time.Time

	mu          sync.Mutex
	busy, all   uint64
	cpu, memory []float64 // one reading every ten seconds, the last hour
}

const machineReadings = 360

type machineState struct {
	CPU       []float64 `json:"cpu"`
	Memory    []float64 `json:"memory"`
	Load      float64   `json:"load"`
	Cores     int       `json:"cores"`
	MemTotal  int64     `json:"memTotal"`
	DiskUsed  float64   `json:"disk"`
	DiskFree  int64     `json:"diskFree"`
	Service   int64     `json:"service"`
	ServiceOf int64     `json:"serviceOf"`
	Tasks     int       `json:"tasks"`
	Started   string    `json:"started"`
}

func newMachine(root string) *machine { return &machine{root: root, started: time.Now()} }

func (m *machine) run() {
	for {
		m.read()
		time.Sleep(10 * time.Second)
	}
}

func text(path string) string { data, _ := os.ReadFile(path); return string(data) }

// cpuTimes returns the busy and the total time from the first line of /proc/stat.
func cpuTimes(stat string) (busy, all uint64) {
	line, _, _ := strings.Cut(stat, "\n")
	for i, field := range strings.Fields(line) {
		if i == 0 || i > 8 {
			continue // the name, and guest time that is already in the others
		}
		n, _ := strconv.ParseUint(field, 10, 64)
		all += n
		if i != 4 && i != 5 { // idle and waiting for the disk
			busy += n
		}
	}
	return
}

func memInfo(info string) (total, free int64) {
	for _, line := range strings.Split(info, "\n") {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		n, _ := strconv.ParseInt(f[1], 10, 64)
		switch f[0] {
		case "MemTotal:":
			total = n << 10
		case "MemAvailable:":
			free = n << 10
		}
	}
	return
}

// inUse leaves out the files the system keeps in memory only until somebody
// needs the room. Counting them would show a healthy service as nearly full.
func inUse(current int64, stat string) int64 {
	for _, line := range strings.Split(stat, "\n") {
		if name, value, ok := strings.Cut(line, " "); ok && name == "inactive_file" {
			n, _ := strconv.ParseInt(strings.TrimSpace(value), 10, 64)
			return max(0, current-n)
		}
	}
	return current
}

func (m *machine) read() {
	busy, all := cpuTimes(text("/proc/stat"))
	total, free := memInfo(text("/proc/meminfo"))
	m.mu.Lock()
	defer m.mu.Unlock()
	if all > m.all && m.all > 0 {
		m.cpu = append(m.cpu, round1(100*float64(busy-m.busy)/float64(all-m.all)))
	}
	if total > 0 {
		m.memory = append(m.memory, round1(100*float64(total-free)/float64(total)))
	}
	m.busy, m.all = busy, all
	if n := len(m.cpu); n > machineReadings {
		m.cpu = append([]float64{}, m.cpu[n-machineReadings:]...)
	}
	if n := len(m.memory); n > machineReadings {
		m.memory = append([]float64{}, m.memory[n-machineReadings:]...)
	}
}

func round1(n float64) float64 { return float64(int(n*10+0.5)) / 10 }

func (m *machine) state() machineState {
	out := machineState{Load: -1, DiskUsed: -1, Service: -1, ServiceOf: -1, Cores: runtime.NumCPU(), Tasks: runtime.NumGoroutine(), Started: m.started.UTC().Format(time.RFC3339)}
	m.mu.Lock()
	out.CPU, out.Memory = append([]float64{}, m.cpu...), append([]float64{}, m.memory...)
	m.mu.Unlock()
	if f := strings.Fields(text("/proc/loadavg")); len(f) > 0 {
		out.Load, _ = strconv.ParseFloat(f[0], 64)
	}
	out.MemTotal, _ = memInfo(text("/proc/meminfo"))
	var disk syscall.Statfs_t
	if syscall.Statfs(m.root, &disk) == nil && disk.Blocks > 0 {
		used := disk.Blocks - disk.Bfree
		out.DiskUsed = round1(100 * float64(used) / float64(used+disk.Bavail))
		out.DiskFree = int64(disk.Bavail) * int64(disk.Bsize)
	}
	if n, err := strconv.ParseInt(strings.TrimSpace(text("/sys/fs/cgroup/memory.current")), 10, 64); err == nil {
		out.Service = inUse(n, text("/sys/fs/cgroup/memory.stat"))
	}
	if n, err := strconv.ParseInt(strings.TrimSpace(text("/sys/fs/cgroup/memory.max")), 10, 64); err == nil {
		out.ServiceOf = n
	}
	return out
}
