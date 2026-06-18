package com.filesync.repository;

import com.filesync.model.SyncHistory;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
public interface SyncHistoryRepository extends JpaRepository<SyncHistory, Long> {
    List<SyncHistory> findTop20ByOrderByTimestampDesc();
    List<SyncHistory> findByFileIdOrderByTimestampDesc(Long fileId);
    long countByStatus(String status);
}
