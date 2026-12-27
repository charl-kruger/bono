#!/bin/sh
# Runs the three Hono benchmark endpoints against each server. Servers run on core 0; the load tool on cores 1-3.
L=${LOAD:-./load/load}
D=${D:-10s}
for port in "$@"; do
  echo "port $port"
  taskset -c 1-3 $L -addr 127.0.0.1:$port -c 64 -d $D -p / | sed 's/^/  GET \/            /'
  taskset -c 1-3 $L -addr 127.0.0.1:$port -c 64 -d $D -p '/id/1?name=bun' | sed 's/^/  GET \/id\/1?name  /'
  taskset -c 1-3 $L -addr 127.0.0.1:$port -c 64 -d $D -m POST -p /json -b '{"hello":"world"}' | sed 's/^/  POST \/json       /'
done
