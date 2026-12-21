package com.astra.engine.state;

import com.astra.engine.common.CorsConfig;
import com.astra.engine.common.GlobalExceptionHandler;
import com.astra.engine.telemetry.FleetService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(HealthController.class)
@Import({GlobalExceptionHandler.class, CorsConfig.class})
class HealthControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private FleetService fleetService;

    @Test
    void getHealth_whenDatabaseReachable_returns200Up() throws Exception {
        when(fleetService.countVehicles()).thenReturn(5L);

        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("astra-backend"))
                .andExpect(jsonPath("$.database").value("UP"))
                .andExpect(jsonPath("$.vehicleCount").value(5));

        mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.service").value("astra-backend"))
                .andExpect(jsonPath("$.database").value("UP"));
    }

    @Test
    void getHealth_whenDatabaseThrows_returns503Down() throws Exception {
        when(fleetService.countVehicles()).thenThrow(new RuntimeException("DB offline"));

        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value("DOWN"))
                .andExpect(jsonPath("$.service").value("astra-backend"))
                .andExpect(jsonPath("$.database").value("DOWN"));
    }
}
