# ============================================================
# Distributed File Sync Platform — Dockerfile
# Multi-stage: Maven Build → JRE Runtime
# ============================================================

# ---- Stage 1: Build ----
FROM maven:3.9.6-eclipse-temurin-17 AS builder

WORKDIR /build

# Cache dependencies first
COPY backend/pom.xml .
RUN mvn dependency:go-offline -q

# Copy source
COPY backend/src ./src

# Copy frontend into Spring Boot static resources
COPY frontend/ ./src/main/resources/static/

# Build the fat JAR
RUN mvn clean package -DskipTests -q

# ---- Stage 2: Runtime ----
FROM eclipse-temurin:17-jre-alpine

WORKDIR /app

# Non-root user for security
RUN addgroup -S filesync && adduser -S filesync -G filesync
USER filesync

# Copy the built JAR
COPY --from=builder /build/target/*.jar app.jar

# Create required directories
RUN mkdir -p /app/storage /app/backups /app/database

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/health || exit 1

# Run
ENTRYPOINT ["java", "-jar", \
  "-Dapp.storage.path=/app/storage", \
  "-Dapp.backup.path=/app/backups", \
  "-Dspring.datasource.url=jdbc:sqlite:/app/database/app.db", \
  "app.jar"]
