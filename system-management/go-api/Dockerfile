FROM golang:1.26-alpine AS build
WORKDIR /app
COPY go.mod *.go ./
RUN go test ./... && CGO_ENABLED=0 go build -trimpath -o /collector .
FROM alpine:3.23
COPY --from=build /collector /collector
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/collector"]
