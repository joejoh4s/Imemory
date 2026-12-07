# The relay: khatru with the event table in PostgreSQL.
# Base images are pinned to exact versions; the Go version matches go.mod.
FROM golang:1.27.3-alpine3.24 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/relay .

FROM alpine:3.24.3
RUN adduser -D -H -u 10001 relay
COPY --from=build /out/relay /usr/local/bin/relay
USER relay
EXPOSE 7777
ENTRYPOINT ["/usr/local/bin/relay"]
