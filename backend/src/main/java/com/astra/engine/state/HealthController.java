package com.astra.engine.state;

import com.astra.engine.telemetry.FleetService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Map;

@RestController
@RequestMapping({"/api/v1/health", "/api/health"})
public class HealthController {

    private final FleetService fleetService;

    public HealthController(FleetService fleetService) {
        this.fleetService = fleetService;
    }

    @GetMapping
    public ResponseEntity<Map<String, Object>> getHealth() {
        try {
            long vehicles = fleetService.countVehicles();
            return ResponseEntity.ok(Map.of(
                    "status", "UP",
                    "service", "astra-backend",
                    "database", "UP",
                    "vehicleCount", vehicles,
                    "timestamp", Instant.now().toString()
            ));
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Map.of(
                    "status", "DOWN",
                    "service", "astra-backend",
                    "database", "DOWN",
                    "timestamp", Instant.now().toString()
            ));
        }
    }
}
