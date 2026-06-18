package com.filesync.service;

import com.filesync.repository.BackupHistoryRepository;
import com.filesync.repository.FileMetadataRepository;
import com.filesync.repository.SyncHistoryRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class StatsService {

    @Value("${app.storage.path:../storage}")
    private String storagePath;

    private final FileMetadataRepository fileRepo;
    private final SyncHistoryRepository syncRepo;
    private final BackupHistoryRepository backupRepo;

    public StatsService(FileMetadataRepository fileRepo, SyncHistoryRepository syncRepo,
                        BackupHistoryRepository backupRepo) {
        this.fileRepo = fileRepo;
        this.syncRepo = syncRepo;
        this.backupRepo = backupRepo;
    }

    /**
     * Main dashboard statistics.
     */
    public Map<String, Object> getDashboardStats() {
        Map<String, Object> stats = new LinkedHashMap<>();

        // File counts and storage
        long totalFiles = fileRepo.countActiveFiles();
        Long storageUsed = fileRepo.getTotalStorageUsed();
        stats.put("totalFiles", totalFiles);
        stats.put("storageUsedBytes", storageUsed != null ? storageUsed : 0L);
        stats.put("storageUsedMB", storageUsed != null ? Math.round(storageUsed / 1024.0 / 1024.0 * 100.0) / 100.0 : 0.0);

        // Backup stats
        long totalBackups = backupRepo.count();
        stats.put("totalBackups", totalBackups);

        // Sync stats
        long syncedItems = syncRepo.countByStatus("SYNCED");
        stats.put("syncedItems", syncedItems);

        // Recent uploads (last 5)
        var recentFiles = fileRepo.findByDeletedFalseOrderByUploadedAtDesc()
                .stream().limit(5).collect(Collectors.toList());
        stats.put("recentUploads", recentFiles);

        // Activity timeline (last 20 sync events)
        stats.put("activityTimeline", syncRepo.findTop20ByOrderByTimestampDesc());

        // Backup status
        var backups = backupRepo.findAllByOrderByCreatedAtDesc();
        stats.put("latestBackup", backups.isEmpty() ? "Never" : backups.get(0).getCreatedAt().toString());
        stats.put("lastSyncTime", getLastSyncTime());

        return stats;
    }

    /**
     * Upload growth chart data — last 7 days.
     */
    public Map<String, Object> getUploadGrowthData() {
        var allFiles = fileRepo.findByDeletedFalseOrderByUploadedAtDesc();
        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("MMM dd");

        // Group by day for last 7 days
        Map<String, Long> countByDay = new LinkedHashMap<>();
        for (int i = 6; i >= 0; i--) {
            LocalDate date = LocalDate.now().minusDays(i);
            String label = date.format(fmt);
            long count = allFiles.stream()
                    .filter(f -> f.getUploadedAt().toLocalDate().equals(date))
                    .count();
            countByDay.put(label, count);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("labels", new ArrayList<>(countByDay.keySet()));
        result.put("data", new ArrayList<>(countByDay.values()));
        return result;
    }

    /**
     * Storage breakdown by file type (doughnut chart).
     */
    public Map<String, Object> getStorageBreakdown() {
        var allFiles = fileRepo.findByDeletedFalseOrderByUploadedAtDesc();
        Map<String, Long> sizeByType = new LinkedHashMap<>();

        for (var file : allFiles) {
            sizeByType.merge(file.getExtension().toUpperCase(), file.getSize(), Long::sum);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("labels", new ArrayList<>(sizeByType.keySet()));
        result.put("data", new ArrayList<>(sizeByType.values()));
        return result;
    }

    /**
     * Backup frequency chart — last 7 days.
     */
    public Map<String, Object> getBackupFrequency() {
        var allBackups = backupRepo.findAllByOrderByCreatedAtDesc();
        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("MMM dd");

        Map<String, Long> countByDay = new LinkedHashMap<>();
        for (int i = 6; i >= 0; i--) {
            LocalDate date = LocalDate.now().minusDays(i);
            String label = date.format(fmt);
            long count = allBackups.stream()
                    .filter(b -> b.getCreatedAt().toLocalDate().equals(date))
                    .count();
            countByDay.put(label, count);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("labels", new ArrayList<>(countByDay.keySet()));
        result.put("data", new ArrayList<>(countByDay.values()));
        return result;
    }

    /**
     * Sync activity chart — last 7 days.
     */
    public Map<String, Object> getSyncActivity() {
        var allSync = syncRepo.findTop20ByOrderByTimestampDesc();
        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("MMM dd");

        Map<String, Long> countByDay = new LinkedHashMap<>();
        for (int i = 6; i >= 0; i--) {
            LocalDate date = LocalDate.now().minusDays(i);
            String label = date.format(fmt);
            long count = allSync.stream()
                    .filter(s -> s.getTimestamp().toLocalDate().equals(date))
                    .count();
            countByDay.put(label, count);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("labels", new ArrayList<>(countByDay.keySet()));
        result.put("data", new ArrayList<>(countByDay.values()));
        return result;
    }

    private String getLastSyncTime() {
        var recent = syncRepo.findTop20ByOrderByTimestampDesc();
        if (recent.isEmpty()) return "Never";
        return recent.get(0).getTimestamp().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }
}
