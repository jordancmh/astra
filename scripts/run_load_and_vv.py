#!/usr/bin/env python3
import concurrent.futures
import json
import math
import statistics
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://56.69.155.162").rstrip("/")


def req(method, path, body=None, timeout=15):
    url = f"{BASE}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            ms = (time.perf_counter() - t0) * 1000.0
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = raw
            return resp.status, ms, parsed
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        ms = (time.perf_counter() - t0) * 1000.0
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = raw
        return e.code, ms, parsed
    except Exception as e:
        ms = (time.perf_counter() - t0) * 1000.0
        return 0, ms, {"error": str(e)}


def pct(vals, p):
    if not vals:
        return 0.0
    s = sorted(vals)
    k = (len(s) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return s[int(k)]
    return s[f] + (s[c] - s[f]) * (k - f)


def summarize(latencies, elapsed_s, errors):
    return {
        "requests": len(latencies) + errors,
        "succeeded": len(latencies),
        "errors": errors,
        "min_ms": round(min(latencies), 2) if latencies else 0,
        "avg_ms": round(statistics.mean(latencies), 2) if latencies else 0,
        "p50_ms": round(pct(latencies, 50), 2),
        "p95_ms": round(pct(latencies, 95), 2),
        "p99_ms": round(pct(latencies, 99), 2),
        "max_ms": round(max(latencies), 2) if latencies else 0,
        "throughput_rps": round((len(latencies) + errors) / max(elapsed_s, 1e-6), 2),
    }


def extract_routes_by_vehicle(fleet_json):
    routes = {}
    for r in fleet_json.get("routes", []):
        vid = r.get("vehicleId") or r.get("vehicle_id")
        if vid:
            routes[vid] = {
                "routeId": r.get("id") or r.get("routeId"),
                "distanceMeters": r.get("distanceMeters", 0),
                "estimatedTimeMs": r.get("estimatedTimeMs", 0),
            }
    return routes


def detect_telemetry_payload():
    """Probe POST /api/v1/telemetry once to match exact backend DTO field names."""
    now_iso = datetime.now(timezone.utc).isoformat()
    candidates = [
        {"vehicleId": "LOAD-01", "latitude": 3.1050, "longitude": 101.6050, "speedKmh": 58.0, "bearing": 90.0, "timestamp": now_iso},
        {"vehicleId": "LOAD-01", "latitude": 3.1050, "longitude": 101.6050, "speed": 58.0, "bearing": 90.0, "timestamp": now_iso},
        {"vehicleId": "LOAD-01", "lat": 3.1050, "lng": 101.6050, "speedKmh": 58.0, "bearing": 90.0},
    ]
    for cand in candidates:
        code, ms, body = req("POST", "/api/v1/telemetry", cand)
        if 200 <= code < 300:
            return cand, code, ms
        last = (code, body)
    print(f"[WARN] Telemetry probe failed ({last}); load test will still benchmark GET /api/v1/fleet.")
    return None, last[0], 0


def run_vv():
    out = {}
    print("\n=== PART 1: V&V SCENARIOS (ISSUE #25) ===")
    req("DELETE", "/api/v1/anomalies")
    req("DELETE", "/api/v1/simulation/reset")

    # VV-01: Seed & Start
    sc, ms_seed, _ = req("POST", "/api/v1/simulation/seed")
    st, ms_start, _ = req("POST", "/api/v1/simulation/start")
    fc, ms_fleet, fleet0 = req("GET", "/api/v1/fleet")
    baseline = extract_routes_by_vehicle(fleet0)
    out["VV-01"] = {
        "seed_status": sc, "seed_ms": round(ms_seed, 2),
        "start_status": st, "fleet_ms": round(ms_fleet, 2),
        "vehicle_count": len(fleet0.get("vehicles", [])),
        "baseline_routes": baseline,
    }
    print(f"[VV-01] Seed={sc} ({ms_seed:.1f} ms), Vehicles={len(fleet0.get('vehicles', []))}, Baseline routes captured.")

    # Test all 4 corridors for VV-02 (LDP), VV-03 (Federal Hwy), + NPE & KLCC for Fig 4.7
    corridors = [
        ("LDP", "VV-02", {"anomalyType": "ROAD_CLOSURE", "severity": "HIGH", "latitude": 3.1085, "longitude": 101.6035, "radiusMeters": 500}),
        ("Federal_Highway", "VV-03", {"anomalyType": "ROAD_CLOSURE", "severity": "HIGH", "latitude": 3.0833, "longitude": 101.5833, "radiusMeters": 600}),
        ("NPE", "CORRIDOR-NPE", {"anomalyType": "ACCIDENT", "severity": "CRITICAL", "latitude": 3.1180, "longitude": 101.6620, "radiusMeters": 400}),
        ("KLCC", "CORRIDOR-KLCC", {"anomalyType": "ROAD_CLOSURE", "severity": "HIGH", "latitude": 3.1579, "longitude": 101.7116, "radiusMeters": 800}),
    ]

    corridor_results = {}
    for name, tag, payload in corridors:
        req("DELETE", "/api/v1/anomalies")
        req("DELETE", "/api/v1/simulation/reset")
        req("POST", "/api/v1/simulation/seed")
        _, _, f_base = req("GET", "/api/v1/fleet")
        base_map = extract_routes_by_vehicle(f_base)
        req("POST", "/api/v1/simulation/start")

        t_inj = time.perf_counter()
        ac, ms_inj, abody = req("POST", "/api/v1/anomalies", payload)
        rerouted = []
        elapsed_reroute = None
        f_after = {}
        while time.perf_counter() - t_inj < 18.0:
            time.sleep(0.5)
            _, _, f_after = req("GET", "/api/v1/fleet")
            rerouted = [v["id"] for v in f_after.get("vehicles", []) if v.get("status") == "REROUTING"]
            if rerouted:
                # wait 1 extra poll for multi-vehicle corridors to finish all vehicles
                if name == "Federal_Highway" and len(rerouted) < 2 and (time.perf_counter() - t_inj) < 10.0:
                    continue
                elapsed_reroute = round(time.perf_counter() - t_inj, 2)
                break

        after_map = extract_routes_by_vehicle(f_after)
        _, _, evs = req("GET", "/api/v1/events?limit=6")
        deltas = {}
        for vid in rerouted:
            b = base_map.get(vid, {})
            a = after_map.get(vid, {})
            deltas[vid] = {
                "baseline_km": round(b.get("distanceMeters", 0) / 1000.0, 2),
                "detour_km": round(a.get("distanceMeters", 0) / 1000.0, 2),
                "baseline_min": round(b.get("estimatedTimeMs", 0) / 60000.0, 2),
                "detour_min": round(a.get("estimatedTimeMs", 0) / 60000.0, 2),
            }
        corridor_results[name] = {
            "tag": tag,
            "inject_status": ac,
            "inject_ms": round(ms_inj, 2),
            "reroute_cycle_s": elapsed_reroute,
            "rerouted_vehicles": sorted(rerouted),
            "route_comparison": deltas,
            "sample_events": evs[:3] if isinstance(evs, list) else evs,
        }
        print(f"[{tag} | {name}] inject={ac} ({ms_inj:.1f} ms) | rerouted={sorted(rerouted)} in {elapsed_reroute}s | deltas={deltas}")

    out["corridors"] = corridor_results

    # VV-04: Clear All & Normalization
    dc, ms_del, _ = req("DELETE", "/api/v1/anomalies")
    time.sleep(0.5)
    _, _, f_norm = req("GET", "/api/v1/fleet")
    nom_count = sum(1 for v in f_norm.get("vehicles", []) if v.get("status") == "NOMINAL")
    out["VV-04"] = {"delete_status": dc, "delete_ms": round(ms_del, 2), "nominal_count": nom_count, "total": len(f_norm.get("vehicles", []))}
    print(f"[VV-04] Clear All={dc} ({ms_del:.1f} ms) | Normalized={nom_count}/{len(f_norm.get('vehicles', []))}")

    # Negative Boundary Tests (for Appendix B)
    neg_code, neg_ms, neg_body = req("POST", "/api/v1/anomalies", {
        "anomalyType": "ROAD_CLOSURE", "severity": "HIGH", "latitude": 4.50, "longitude": 101.60, "radiusMeters": 500
    })
    out["negative_oob_anomaly"] = {"status": neg_code, "ms": round(neg_ms, 2), "body": neg_body}
    print(f"[NEG-OOB] Out-of-bounds anomaly -> HTTP {neg_code} ({neg_ms:.1f} ms)")

    req("DELETE", "/api/v1/anomalies")
    req("DELETE", "/api/v1/simulation/reset")
    return out


def run_load_tests():
    print("\n=== PART 2: CONCURRENT LOAD TESTS — 10 / 25 / 50 AGENTS (ISSUE #24 / VV-05) ===")
    req("DELETE", "/api/v1/anomalies")
    req("DELETE", "/api/v1/simulation/reset")
    req("POST", "/api/v1/simulation/seed")

    tel_template, tel_code, tel_ms = detect_telemetry_payload()
    print(f"[PROBE] Telemetry template valid={tel_template is not None} (HTTP {tel_code}, {tel_ms:.1f} ms)")

    results = {}
    rounds_per_agent = 10  # 10 agents=100 reqs, 25=250 reqs, 50=500 reqs per endpoint

    for n_agents in [10, 25, 50]:
        # 1) Concurrent POST /api/v1/telemetry (write load)
        tel_lat, tel_err = [], 0
        if tel_template is not None:
            def tel_worker(agent_idx):
                lats, errs = [], 0
                for step in range(rounds_per_agent):
                    p = dict(tel_template)
                    p["vehicleId"] = f"LOAD-{agent_idx:02d}"
                    lat_k = "latitude" if "latitude" in p else "lat"
                    lng_k = "longitude" if "longitude" in p else "lng"
                    p[lat_k] = round(3.04 + (agent_idx % 10) * 0.012 + step * 0.0005, 5)
                    p[lng_k] = round(101.55 + (agent_idx // 10) * 0.025 + step * 0.0005, 5)
                    if "timestamp" in p:
                        p["timestamp"] = datetime.now(timezone.utc).isoformat()
                    code, ms, _ = req("POST", "/api/v1/telemetry", p)
                    if 200 <= code < 300:
                        lats.append(ms)
                    else:
                        errs += 1
                return lats, errs

            t0 = time.perf_counter()
            with concurrent.futures.ThreadPoolExecutor(max_workers=n_agents) as ex:
                for lats, errs in ex.map(tel_worker, range(1, n_agents + 1)):
                    tel_lat.extend(lats)
                    tel_err += errs
            tel_elapsed = time.perf_counter() - t0
            tel_summary = summarize(tel_lat, tel_elapsed, tel_err)
        else:
            tel_summary = None

        # 2) Concurrent GET /api/v1/fleet (read/spatial aggregation load)
        flt_lat, flt_err = [], 0
        def fleet_worker(_):
            lats, errs = [], 0
            for _ in range(rounds_per_agent):
                code, ms, _ = req("GET", "/api/v1/fleet")
                if 200 <= code < 300:
                    lats.append(ms)
                else:
                    errs += 1
            return lats, errs

        t0 = time.perf_counter()
        with concurrent.futures.ThreadPoolExecutor(max_workers=n_agents) as ex:
            for lats, errs in ex.map(fleet_worker, range(n_agents)):
                flt_lat.extend(lats)
                flt_err += errs
        flt_elapsed = time.perf_counter() - t0
        flt_summary = summarize(flt_lat, flt_elapsed, flt_err)

        results[f"{n_agents}_agents"] = {
            "telemetry_post": tel_summary,
            "fleet_get": flt_summary,
        }
        print(f"\n--- {n_agents} Concurrent Agents ({rounds_per_agent} reqs/agent) ---")
        if tel_summary:
            print(f"  POST /api/v1/telemetry : avg={tel_summary['avg_ms']}ms | p50={tel_summary['p50_ms']}ms | p95={tel_summary['p95_ms']}ms | p99={tel_summary['p99_ms']}ms | rps={tel_summary['throughput_rps']} | err={tel_summary['errors']}")
        print(f"  GET  /api/v1/fleet     : avg={flt_summary['avg_ms']}ms | p50={flt_summary['p50_ms']}ms | p95={flt_summary['p95_ms']}ms | p99={flt_summary['p99_ms']}ms | rps={flt_summary['throughput_rps']} | err={flt_summary['errors']}")

    req("DELETE", "/api/v1/simulation/reset")
    return results


if __name__ == "__main__":
    report = {
        "target": BASE,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "vv": run_vv(),
        "load_tests": run_load_tests(),
    }
    out_file = "benchmark_results.json"
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(f"\nSaved full JSON results to {out_file}")
