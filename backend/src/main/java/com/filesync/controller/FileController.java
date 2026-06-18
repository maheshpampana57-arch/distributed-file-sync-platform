package com.filesync.controller;

import com.filesync.model.FileMetadata;
import com.filesync.service.FileService;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.net.MalformedURLException;
import java.nio.file.Path;
import java.util.*;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
public class FileController {

    private final FileService fileService;

    public FileController(FileService fileService) {
        this.fileService = fileService;
    }

    /**
     * POST /api/upload — Upload a file
     */
    @PostMapping("/upload")
    public ResponseEntity<?> uploadFile(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "folder", defaultValue = "/") String folder) {
        try {
            FileMetadata meta = fileService.uploadFile(file, folder);
            return ResponseEntity.ok(Map.of(
                    "success", true,
                    "message", "File uploaded successfully",
                    "file", meta
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Upload failed: " + e.getMessage()));
        }
    }

    /**
     * GET /api/files — List all files
     */
    @GetMapping("/files")
    public ResponseEntity<?> listFiles(
            @RequestParam(value = "search", required = false) String search,
            @RequestParam(value = "folder", required = false) String folder) {
        try {
            List<FileMetadata> files;
            if (search != null && !search.isBlank()) {
                files = fileService.searchFiles(search);
            } else if (folder != null && !folder.isBlank()) {
                files = fileService.listByFolder(folder);
            } else {
                files = fileService.listFiles();
            }
            return ResponseEntity.ok(Map.of("success", true, "files", files, "total", files.size()));
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /**
     * GET /api/file/{id}/download — Download a file
     */
    @GetMapping("/file/{id}/download")
    public ResponseEntity<Resource> downloadFile(@PathVariable Long id) {
        try {
            Path filePath = fileService.getFilePath(id);
            Resource resource = new UrlResource(filePath.toUri());

            if (!resource.exists()) {
                return ResponseEntity.notFound().build();
            }

            String contentType = "application/octet-stream";
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(contentType))
                    .header(HttpHeaders.CONTENT_DISPOSITION,
                            "attachment; filename=\"" + resource.getFilename() + "\"")
                    .body(resource);
        } catch (MalformedURLException e) {
            return ResponseEntity.badRequest().build();
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        }
    }

    /**
     * DELETE /api/file/{id} — Delete a file
     */
    @DeleteMapping("/file/{id}")
    public ResponseEntity<?> deleteFile(@PathVariable Long id) {
        try {
            fileService.deleteFile(id);
            return ResponseEntity.ok(Map.of("success", true, "message", "File deleted successfully"));
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Delete failed: " + e.getMessage()));
        }
    }

    /**
     * PUT /api/rename/{id} — Rename a file
     */
    @PutMapping("/rename/{id}")
    public ResponseEntity<?> renameFile(@PathVariable Long id, @RequestBody Map<String, String> body) {
        String newName = body.get("newName");
        if (newName == null || newName.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "New name is required"));
        }
        try {
            FileMetadata updated = fileService.renameFile(id, newName);
            return ResponseEntity.ok(Map.of("success", true, "message", "File renamed", "file", updated));
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Rename failed: " + e.getMessage()));
        }
    }

    /**
     * PUT /api/move/{id} — Move file to folder
     */
    @PutMapping("/move/{id}")
    public ResponseEntity<?> moveFile(@PathVariable Long id, @RequestBody Map<String, String> body) {
        String targetFolder = body.get("folder");
        if (targetFolder == null || targetFolder.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Target folder is required"));
        }
        try {
            FileMetadata updated = fileService.moveFile(id, targetFolder);
            return ResponseEntity.ok(Map.of("success", true, "message", "File moved", "file", updated));
        } catch (NoSuchElementException e) {
            return ResponseEntity.notFound().build();
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("success", false, "message", "Move failed: " + e.getMessage()));
        }
    }

    /**
     * GET /api/versions/{name} — Get version history
     */
    @GetMapping("/versions/{name}")
    public ResponseEntity<?> getVersionHistory(@PathVariable String name) {
        List<FileMetadata> versions = fileService.getVersionHistory(name);
        return ResponseEntity.ok(Map.of("success", true, "versions", versions));
    }
}
