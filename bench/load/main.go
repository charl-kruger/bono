// load: a small keep-alive HTTP/1.1 load generator with no dependencies.
// Each connection sends one request, reads one full response, and repeats.
package main

import (
	"bufio"
	"bytes"
	"flag"
	"fmt"
	"net"
	"os"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:3000", "host:port")
	method := flag.String("m", "GET", "method")
	path := flag.String("p", "/", "path and query")
	body := flag.String("b", "", "body")
	ctype := flag.String("t", "application/json", "content type when body is set")
	conns := flag.Int("c", 64, "connections")
	dur := flag.Duration("d", 10*time.Second, "duration")
	warm := flag.Duration("w", 2*time.Second, "warmup")
	flag.Parse()

	var req bytes.Buffer
	fmt.Fprintf(&req, "%s %s HTTP/1.1\r\nHost: %s\r\nUser-Agent: load/1\r\n", *method, *path, *addr)
	if *body != "" {
		fmt.Fprintf(&req, "Content-Type: %s\r\nContent-Length: %d\r\n", *ctype, len(*body))
	}
	req.WriteString("\r\n")
	req.WriteString(*body)
	raw := req.Bytes()

	var count, errs atomic.Int64
	var recording, stop atomic.Bool
	lats := make([][]time.Duration, *conns)
	statuses := make([]map[int]int64, *conns)
	var wg sync.WaitGroup
	for i := 0; i < *conns; i++ {
		wg.Add(1)
		statuses[i] = map[int]int64{}
		go func(i int) {
			defer wg.Done()
			c, err := net.Dial("tcp", *addr)
			if err != nil {
				errs.Add(1)
				return
			}
			defer c.Close()
			r := bufio.NewReaderSize(c, 64*1024)
			for !stop.Load() {
				t0 := time.Now()
				if _, err := c.Write(raw); err != nil {
					errs.Add(1)
					return
				}
				status, err := readResponse(r)
				if err != nil {
					errs.Add(1)
					return
				}
				if recording.Load() {
					count.Add(1)
					statuses[i][status]++
					lats[i] = append(lats[i], time.Since(t0))
				}
			}
		}(i)
	}
	time.Sleep(*warm)
	recording.Store(true)
	start := time.Now()
	time.Sleep(*dur)
	recording.Store(false)
	el := time.Since(start)
	stop.Store(true)
	wg.Wait()

	all := []time.Duration{}
	st := map[int]int64{}
	for i := range lats {
		all = append(all, lats[i]...)
		for k, v := range statuses[i] {
			st[k] += v
		}
	}
	sort.Slice(all, func(a, b int) bool { return all[a] < all[b] })
	pct := func(p float64) float64 {
		if len(all) == 0 {
			return 0
		}
		return float64(all[int(float64(len(all)-1)*p)].Microseconds()) / 1000
	}
	var sum time.Duration
	for _, d := range all {
		sum += d
	}
	mean := 0.0
	if len(all) > 0 {
		mean = float64(sum.Microseconds()) / float64(len(all)) / 1000
	}
	fmt.Printf("{\"rps\":%.0f,\"requests\":%d,\"errors\":%d,\"mean_ms\":%.3f,\"p50_ms\":%.3f,\"p99_ms\":%.3f,\"max_ms\":%.3f,\"statuses\":%s}\n",
		float64(count.Load())/el.Seconds(), count.Load(), errs.Load(), mean, pct(0.5), pct(0.99), pct(1.0), fmtMap(st))
	if errs.Load() > 0 {
		os.Exit(1)
	}
}

func fmtMap(m map[int]int64) string {
	s := "{"
	first := true
	for k, v := range m {
		if !first {
			s += ","
		}
		first = false
		s += fmt.Sprintf("\"%d\":%d", k, v)
	}
	return s + "}"
}

// readResponse reads one response framed by Content-Length or chunked encoding.
func readResponse(r *bufio.Reader) (int, error) {
	line, err := r.ReadSlice('\n')
	if err != nil {
		return 0, err
	}
	if len(line) < 12 {
		return 0, fmt.Errorf("short status line")
	}
	status, _ := strconv.Atoi(string(line[9:12]))
	cl := -1
	chunked := false
	for {
		h, err := r.ReadSlice('\n')
		if err != nil {
			return 0, err
		}
		if len(h) <= 2 {
			break
		}
		if len(h) > 15 && bytes.EqualFold(h[:15], []byte("content-length:")) {
			cl, _ = strconv.Atoi(string(bytes.TrimSpace(h[15:])))
		}
		if len(h) > 18 && bytes.EqualFold(h[:18], []byte("transfer-encoding:")) && bytes.Contains(bytes.ToLower(h), []byte("chunked")) {
			chunked = true
		}
	}
	if chunked {
		for {
			l, err := r.ReadSlice('\n')
			if err != nil {
				return 0, err
			}
			n, _ := strconv.ParseInt(string(bytes.TrimSpace(l)), 16, 64)
			if _, err := r.Discard(int(n) + 2); err != nil {
				return 0, err
			}
			if n == 0 {
				return status, nil
			}
		}
	}
	if cl > 0 {
		if _, err := r.Discard(cl); err != nil {
			return 0, err
		}
	}
	return status, nil
}
