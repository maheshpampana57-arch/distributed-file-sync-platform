package com.filesync.controller;

import com.filesync.service.BackupService;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.Map;
import java.util.NoSuchElementException;

@RestController
@RequestMapping("/api/backup")
@CrossOrigin(origins = "*")
public class BackupController {

    private final BackupService backupService;

    public BackupController(BackupService backupService) {
        this.backupService = backupService;
    }

    /**
     * POST /api/backup/create — Create a new backup
     */
    @PostMapping("/create")
    public ResponseEntity<?> createBackup() {
        try {
            var backup = backupService.createBackup();
            return ResponseEntity.ok(Map.of(
                    "success", true,
                    "message", "Backup created successfully",
                    "backup", backup
            ));
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Backup failed: " + e.getMessage()));
        }
    }

    /**
     * POST /api/backup/restore/{id} — Restore from backup
     */
    @PostMapping("/restore/{id}")
    public ResponseEntity<?> restoreBackup(@PathVariable Long id) {
        try {
            backupService.restoreBackup(id);
            return ResponseEntity.ok(Map.of("success", true, "message", "Backup restored successfully"));
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Restore failed: " + e.getMessage()));
        }
    }

    /**
     * GET /api/backup/history — List all backups
     */
    @GetMapping("/history")
    public ResponseEntity<?> getBackupHistory() {
        var backups = backupService.listBackups();
        return ResponseEntity.ok(Map.of("success", true, "backups", backups, "total", backups.size()));
    }

    /**
     * GET /api/backup/stats — Backup statistics
     */
    @GetMapping("/stats")
    public ResponseEntity<?> getBackupStats() {
        return ResponseEntity.ok(backupService.getStats());
    }

    /**
     * DELETE /api/backup/{id} — Delete a backup
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<?> deleteBackup(@PathVariable Long id) {
        try {
            backupService.deleteBackup(id);
            return ResponseEntity.ok(Map.of("success", true, "message", "Backup deleted"));
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Delete failed: " + e.getMessage()));
        }
    }
}
