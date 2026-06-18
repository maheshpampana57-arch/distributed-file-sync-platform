package com.filesync.controller;

import com.filesync.service.StatsService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
public class DashboardController {

    private final StatsService statsService;

    public DashboardController(StatsService statsService) {
        this.statsService = statsService;
    }

    /**
     * GET /api/stats — Dashboard statistics
     */
    @GetMapping("/stats")
    public ResponseEntity<?> getDashboardStats() {
        return ResponseEntity.ok(statsService.getDashboardStats());
    }

    /**
     * GET /api/history — Combined activity history
     */
    @GetMapping("/history")
    public ResponseEntity<?> getHistory() {
        return ResponseEntity.ok(statsService.getDashboardStats().get("activityTimeline"));
    }

    /**
     * GET /api/health — Health check
     */
    @GetMapping("/health")
    public ResponseEntity<?> health() {
        return ResponseEntity.ok(Map.of(
                "status", "UP",
                "service", "Distributed File Sync Platform",
                "version", "1.0.0",
                "timestamp", java.time.LocalDateTime.now().toString()
        ));
    }

    /**
     * GET /api/analytics/uploads — Upload growth chart data
     */
    @GetMapping("/analytics/uploads")
    public ResponseEntity<?> uploadGrowth() {
        return ResponseEntity.ok(statsService.getUploadGrowthData());
    }

    /**
     * GET /api/analytics/storage — Storage breakdown chart data
     */
    @GetMapping("/analytics/storage")
    public ResponseEntity<?> storageBreakdown() {
        return ResponseEntity.ok(statsService.getStorageBreakdown());
    }

    /**
     * GET /api/analytics/backups — Backup frequency chart data
     */
    @GetMapping("/analytics/backups")
    public ResponseEntity<?> backupFrequency() {
        return ResponseEntity.ok(statsService.getBackupFrequency());
    }

    /**
     * GET /api/analytics/sync — Sync activity chart data
     */
    @GetMapping("/analytics/sync")
    public ResponseEntity<?> syncActivity() {
        return ResponseEntity.ok(statsService.getSyncActivity());
    }
}
