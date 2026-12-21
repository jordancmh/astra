# Stage 1: Build Spring Boot fat JAR with Maven & JDK 21
FROM maven:3.9.9-eclipse-temurin-21-alpine AS build
WORKDIR /workspace

COPY pom.xml .
RUN mvn -B -ntp dependency:go-offline

COPY src ./src
RUN mvn -B -ntp clean package -DskipTests

# Stage 2: Lightweight Java 21 JRE runtime
FROM eclipse-temurin:21-jre-alpine AS runtime
RUN addgroup -S astra && adduser -S astra -G astra

WORKDIR /app
COPY --from=build --chown=astra:astra /workspace/target/*.jar /app/app.jar

USER astra

ENV SERVER_PORT=8080 \
    JAVA_OPTS="-XX:+UseContainerSupport -Xmx512m -Xms256m"

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=5s --start-period=35s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/v1/health || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
