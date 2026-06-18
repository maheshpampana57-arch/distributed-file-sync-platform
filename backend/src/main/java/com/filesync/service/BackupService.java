package com.filesync.service;

import com.filesync.model.BackupHistory;
import com.filesync.repository.BackupHistoryRepository;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipArchiveInputStream;
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Stream;

@Service
public class BackupService {

    @Value("${app.storage.path:../storage}")
    private String storagePath;

    @Value("${app.backup.path:../backups}")
    private String backupPath;

    private final BackupHistoryRepository backupRepo;

    public BackupService(BackupHistoryRepository backupRepo) {
        this.backupRepo = backupRepo;
    }

    /**
     * Create a ZIP snapshot of the entire storage directory.
     */
    public BackupHistory createBackup() throws IOException {
        Path sourceDir = Paths.get(storagePath);
        Path backupDir = Paths.get(backupPath);
        Files.createDirectories(backupDir);

        String timestamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss"));
        String backupName = "backup_" + timestamp + ".zip";
        Path backupFile = backupDir.resolve(backupName);

        int[] fileCount = {0};

        try (ZipArchiveOutputStream zos = new ZipArchiveOutputStream(
                new BufferedOutputStream(new FileOutputStream(backupFile.toFile())))) {

            zos.setEncoding("UTF-8");

            if (Files.exists(sourceDir)) {
                Files.walkFileTree(sourceDir, new SimpleFileVisitor<>() {
                    @Override
                    public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                        String entryName = sourceDir.relativize(file).toString().replace("\\", "/");
                        ZipArchiveEntry entry = new ZipArchiveEntry(file.toFile(), entryName);
                        zos.putArchiveEntry(entry);
                        Files.copy(file, zos);
                        zos.closeArchiveEntry();
                        fileCount[0]++;
                        return FileVisitResult.CONTINUE;
                    }
                });
            }
        }

        long sizeBytes = Files.exists(backupFile) ? Files.size(backupFile) : 0L;
        BackupHistory history = new BackupHistory(backupName, backupFile.toAbsolutePath().toString(), sizeBytes, fileCount[0]);
        return backupRepo.save(history);
    }

    /**
     * Restore a backup — extracts ZIP to the storage directory.
     */
    public void restoreBackup(Long backupId) throws IOException {
        BackupHistory backup = backupRepo.findById(backupId)
                .orElseThrow(() -> new NoSuchElementException("Backup not found: " + backupId));

        Path backupFile = Paths.get(backup.getFilePath());
        if (!Files.exists(backupFile)) {
            throw new FileNotFoundException("Backup file missing: " + backup.getFilePath());
        }

        Path restoreDir = Paths.get(storagePath);
        Files.createDirectories(restoreDir);

        try (ZipArchiveInputStream zis = new ZipArchiveInputStream(
                new BufferedInputStream(new FileInputStream(backupFile.toFile())))) {

            ZipArchiveEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                Path outPath = restoreDir.resolve(entry.getName()).normalize();

                // Security: prevent ZIP slip
                if (!outPath.startsWith(restoreDir)) {
                    throw new SecurityException("ZIP slip attack detected: " + entry.getName());
                }

                if (entry.isDirectory()) {
                    Files.createDirectories(outPath);
                } else {
                    Files.createDirectories(outPath.getParent());
                    Files.copy(zis, outPath, StandardCopyOption.REPLACE_EXISTING);
                }
            }
        }

        backup.setRestoredAt(LocalDateTime.now());
        backup.setStatus("RESTORED");
        backupRepo.save(backup);
    }

    /**
     * List all backups ordered by date desc.
     */
    public List<BackupHistory> listBackups() {
        return backupRepo.findAllByOrderByCreatedAtDesc();
    }

    /**
     * Get backup statistics.
     */
    public Map<String, Object> getStats() {
        List<BackupHistory> all = backupRepo.findAll();
        long totalSize = all.stream().mapToLong(b -> b.getSizeBytes() != null ? b.getSizeBytes() : 0).sum();
        long restoreCount = all.stream().filter(b -> "RESTORED".equals(b.getStatus())).count();

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("totalBackups", all.size());
        stats.put("totalSizeBytes", totalSize);
        stats.put("restoreCount", restoreCount);
        stats.put("latestBackup", all.isEmpty() ? null : backupRepo.findAllByOrderByCreatedAtDesc().get(0).getCreatedAt());
        return stats;
    }

    /**
     * Delete a backup entry and its file.
     */
    public void deleteBackup(Long id) throws IOException {
        BackupHistory backup = backupRepo.findById(id)
                .orElseThrow(() -> new NoSuchElementException("Backup not found: " + id));
        Files.deleteIfExists(Paths.get(backup.getFilePath()));
        backupRepo.deleteById(id);
    }
}
