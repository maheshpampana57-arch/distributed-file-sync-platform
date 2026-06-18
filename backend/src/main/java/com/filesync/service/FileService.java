package com.filesync.service;

import com.filesync.model.FileMetadata;
import com.filesync.model.SyncHistory;
import com.filesync.repository.FileMetadataRepository;
import com.filesync.repository.SyncHistoryRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.*;
import java.util.*;

@Service
public class FileService {

    private static final Set<String> ALLOWED_EXTENSIONS = Set.of(
            "pdf", "docx", "txt", "png", "jpg", "jpeg", "zip", "doc", "csv", "xlsx"
    );
    private static final long MAX_FILE_SIZE = 50L * 1024 * 1024; // 50 MB

    @Value("${app.storage.path:../storage}")
    private String storagePath;

    private final FileMetadataRepository fileRepo;
    private final SyncHistoryRepository syncRepo;

    public FileService(FileMetadataRepository fileRepo, SyncHistoryRepository syncRepo) {
        this.fileRepo = fileRepo;
        this.syncRepo = syncRepo;
    }

    /**
     * Upload a file with validation, versioning, and metadata persistence.
     */
    public FileMetadata uploadFile(MultipartFile file, String folderPath) throws IOException {
        // Validate not empty
        if (file.isEmpty()) {
            throw new IllegalArgumentException("File is empty");
        }

        // Validate size
        if (file.getSize() > MAX_FILE_SIZE) {
            throw new IllegalArgumentException("File exceeds 50 MB limit");
        }

        String originalName = sanitizeFileName(Objects.requireNonNull(file.getOriginalFilename()));
        String extension = getExtension(originalName).toLowerCase();

        // Validate extension
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            throw new IllegalArgumentException("File type not allowed: " + extension);
        }

        // Determine version
        String baseName = getBaseName(originalName);
        List<FileMetadata> existing = fileRepo.findByOriginalNameAndDeletedFalseOrderByVersionDesc(originalName);
        int version = existing.isEmpty() ? 1 : existing.get(0).getVersion() + 1;

        // Build storage filename with versioning
        String storedFilename = version == 1
                ? originalName
                : baseName + "_v" + version + "." + extension;

        // Ensure storage directory exists
        String targetFolder = folderPath != null && !folderPath.isBlank() ? folderPath : "/";
        Path storageDir = Paths.get(storagePath, normalizeFolderPath(targetFolder));
        Files.createDirectories(storageDir);

        // Save physical file
        Path destination = storageDir.resolve(storedFilename);
        Files.copy(file.getInputStream(), destination, StandardCopyOption.REPLACE_EXISTING);

        // Build metadata
        FileMetadata meta = new FileMetadata();
        meta.setFilename(storedFilename);
        meta.setOriginalName(originalName);
        meta.setStoragePath(destination.toAbsolutePath().toString());
        meta.setExtension(extension);
        meta.setSize(file.getSize());
        meta.setVersion(version);
        meta.setFolderPath(targetFolder);
        meta.setMimeType(file.getContentType());

        FileMetadata saved = fileRepo.save(meta);

        // Log sync event
        syncRepo.save(new SyncHistory(saved.getId(), "UPLOAD", "Device-A", "SYNCED"));

        return saved;
    }

    /**
     * List all active files.
     */
    public List<FileMetadata> listFiles() {
        return fileRepo.findByDeletedFalseOrderByUploadedAtDesc();
    }

    /**
     * List files by folder.
     */
    public List<FileMetadata> listByFolder(String folderPath) {
        return fileRepo.findByFolderPathAndDeletedFalse(folderPath);
    }

    /**
     * Download a file — returns its physical path.
     */
    public Path getFilePath(Long id) {
        FileMetadata meta = fileRepo.findById(id)
                .filter(f -> !f.isDeleted())
                .orElseThrow(() -> new NoSuchElementException("File not found: " + id));
        return Paths.get(meta.getStoragePath());
    }

    /**
     * Soft-delete a file and its physical copy.
     */
    public void deleteFile(Long id) throws IOException {
        FileMetadata meta = fileRepo.findById(id)
                .filter(f -> !f.isDeleted())
                .orElseThrow(() -> new NoSuchElementException("File not found: " + id));

        // Delete physical file
        Path filePath = Paths.get(meta.getStoragePath());
        Files.deleteIfExists(filePath);

        // Soft delete metadata
        meta.setDeleted(true);
        fileRepo.save(meta);

        syncRepo.save(new SyncHistory(id, "DELETE", "Device-A", "SYNCED"));
    }

    /**
     * Rename a file (metadata + physical).
     */
    public FileMetadata renameFile(Long id, String newName) throws IOException {
        FileMetadata meta = fileRepo.findById(id)
                .filter(f -> !f.isDeleted())
                .orElseThrow(() -> new NoSuchElementException("File not found: " + id));

        newName = sanitizeFileName(newName);
        String extension = getExtension(newName).toLowerCase();
        if (!ALLOWED_EXTENSIONS.contains(extension)) {
            throw new IllegalArgumentException("File type not allowed: " + extension);
        }

        Path oldPath = Paths.get(meta.getStoragePath());
        Path newPath = oldPath.getParent().resolve(newName);
        Files.move(oldPath, newPath, StandardCopyOption.REPLACE_EXISTING);

        meta.setFilename(newName);
        meta.setOriginalName(newName);
        meta.setStoragePath(newPath.toAbsolutePath().toString());
        meta.setExtension(extension);
        meta.setVersion(1);

        FileMetadata saved = fileRepo.save(meta);
        syncRepo.save(new SyncHistory(id, "RENAME", "Device-A", "SYNCED"));
        return saved;
    }

    /**
     * Move a file to a different folder.
     */
    public FileMetadata moveFile(Long id, String newFolder) throws IOException {
        FileMetadata meta = fileRepo.findById(id)
                .filter(f -> !f.isDeleted())
                .orElseThrow(() -> new NoSuchElementException("File not found: " + id));

        Path oldPath = Paths.get(meta.getStoragePath());
        Path newDir = Paths.get(storagePath, normalizeFolderPath(newFolder));
        Files.createDirectories(newDir);
        Path newPath = newDir.resolve(meta.getFilename());
        Files.move(oldPath, newPath, StandardCopyOption.REPLACE_EXISTING);

        meta.setFolderPath(newFolder);
        meta.setStoragePath(newPath.toAbsolutePath().toString());

        return fileRepo.save(meta);
    }

    /**
     * Search files by name/type.
     */
    public List<FileMetadata> searchFiles(String query) {
        if (query == null || query.isBlank()) return listFiles();
        return fileRepo.searchFiles(query.trim());
    }

    /**
     * Get version history for a file.
     */
    public List<FileMetadata> getVersionHistory(String originalName) {
        return fileRepo.findByOriginalNameAndDeletedFalseOrderByVersionDesc(originalName);
    }

    // ---- Utilities ----

    private String sanitizeFileName(String name) {
        return name.replaceAll("[^a-zA-Z0-9._\\-]", "_");
    }

    private String getExtension(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot >= 0 ? filename.substring(dot + 1) : "";
    }

    private String getBaseName(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot >= 0 ? filename.substring(0, dot) : filename;
    }

    private String normalizeFolderPath(String folderPath) {
        return folderPath.replaceAll("^/+", "").replaceAll("[^a-zA-Z0-9/_\\-]", "_");
    }
}
