package com.filesync.controller;

import com.filesync.service.SyncService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/sync")
@CrossOrigin(origins = "*")
public class SyncController {

    private final SyncService syncService;

    public SyncController(SyncService syncService) {
        this.syncService = syncService;
    }

    /**
     * POST /api/sync/start — Start sync
     */
    @PostMapping("/start")
    public ResponseEntity<?> startSync() {
        syncService.startSync();
        return ResponseEntity.ok(Map.of("success", true, "message", "Sync started", "state", "RUNNING"));
    }

    /**
     * POST /api/sync/pause — Pause sync
     */
    @PostMapping("/pause")
    public ResponseEntity<?> pauseSync() {
        syncService.pauseSync();
        return ResponseEntity.ok(Map.of("success", true, "message", "Sync paused", "state", "PAUSED"));
    }

    /**
     * POST /api/sync/resume — Resume sync
     */
    @PostMapping("/resume")
    public ResponseEntity<?> resumeSync() {
        syncService.resumeSync();
        return ResponseEntity.ok(Map.of("success", true, "message", "Sync resumed", "state", "RUNNING"));
    }

    /**
     * GET /api/sync/status — Get current sync status
     */
    @GetMapping("/status")
    public ResponseEntity<?> getSyncStatus() {
        return ResponseEntity.ok(syncService.getStatus());
    }

    /**
     * GET /api/sync/history — Get sync history
     */
    @GetMapping("/history")
    public ResponseEntity<?> getSyncHistory() {
        return ResponseEntity.ok(Map.of("success", true, "history", syncService.getHistory()));
    }
}
