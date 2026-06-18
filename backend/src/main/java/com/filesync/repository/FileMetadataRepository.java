package com.filesync.repository;

import com.filesync.model.FileMetadata;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import java.util.List;
import java.util.Optional;

@Repository
public interface FileMetadataRepository extends JpaRepository<FileMetadata, Long> {

    List<FileMetadata> findByDeletedFalseOrderByUploadedAtDesc();

    List<FileMetadata> findByFolderPathAndDeletedFalse(String folderPath);

    @Query("SELECT f FROM FileMetadata f WHERE f.deleted = false AND " +
           "(LOWER(f.filename) LIKE LOWER(CONCAT('%', :query, '%')) OR " +
           "LOWER(f.extension) LIKE LOWER(CONCAT('%', :query, '%')))")
    List<FileMetadata> searchFiles(@Param("query") String query);

    @Query("SELECT f FROM FileMetadata f WHERE f.deleted = false AND f.extension = :ext ORDER BY f.uploadedAt DESC")
    List<FileMetadata> findByExtension(@Param("ext") String ext);

    @Query("SELECT SUM(f.size) FROM FileMetadata f WHERE f.deleted = false")
    Long getTotalStorageUsed();

    @Query("SELECT COUNT(f) FROM FileMetadata f WHERE f.deleted = false")
    Long countActiveFiles();

    List<FileMetadata> findByOriginalNameAndDeletedFalseOrderByVersionDesc(String originalName);

    Optional<FileMetadata> findByFilenameAndDeletedFalse(String filename);
}
