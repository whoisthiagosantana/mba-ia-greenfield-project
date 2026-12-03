# phase-03-videos — Progress

**Status:** completed
**SIs:** 15/15 completed

## Linha de base (antes do SI-03.1)

- `npm test -- --runInBand`: 143/144, 1 suíte falhando (`migrations.integration-spec.ts`, tipo enum residual em banco já migrado); o Jest não encerrava
- `npm test` (como configurado, em paralelo): 132/144, 3 suítes falhando
- `npm run test:e2e`: 52/52
- `npx tsc --noEmit`: código 0
- `npm run lint`: 150 erros e 40 avisos em arquivos das Fases 01 e 02
- Correção em `bugfix/lint-and-test-baseline` (da `dev`, antes da fase): 144/144, e2e 52/52, `tsc` 0, lint 0 erros e 23 avisos

### SI-03.1 — Infra: MinIO, Redis, FFmpeg e dependências
- **Status:** completed
- **Tests:** no tests (infra); `docker compose ps` com `db`, `minio` e `redis` saudáveis; `ffmpeg`/`ffprobe` 5.1.9 saem com código 0; `maxmemory-policy` = `noeviction`
- **Observations:**
  - Versões resolvidas: `@nestjs/bullmq` 11.0.5, `bullmq` 5.81.6, `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` 3.1184.0.
  - `Dockerfile.dev` passou a instalar `ca-certificates` explicitamente, porque `--no-install-recommends` deixaria o `curl` sem ele.
  - Foi criado também o volume nomeado `redis-data`.
  - Suíte existente depois do SI: a primeira rodada, logo após recriar o contêiner, teve 4 falhas em `auth.service.integration-spec.ts`; não reproduziu (suíte isolada 25/25; suíte completa 144/144 duas vezes, uma delas com o cache do Jest limpo). A saída da falha não foi capturada.

### SI-03.2 — Configurar storage, fila e ambiente de teste
- **Status:** completed
- **Tests:** 14/14 passing (`src/config`: storage, queue, swagger, env.validation); `tsc --noEmit` 0
- **Observations:**
  - `testTimeout: 30000` nas duas configs do Jest, além do `maxWorkers: 1` do plano: os testes de integração desta fase usam storage, fila e FFmpeg reais.
  - Corrigida no `.env.example` a linha `MAIL_FROM`, anterior à fase: o Docker Compose não conseguia ler um `.env` copiado do exemplo (`unexpected character "<"`).

### SI-03.3 — Implementar o StorageService
- **Status:** completed
- **Tests:** 9/9 passing (storage.service, storage-urls, storage.module — MinIO real); `tsc --noEmit` 0
- **Observations:**
  - `StorageService` traduz erros do storage em `MultipartUploadNotFoundError` e `InvalidUploadPartsError`; `listParts` devolve `null` quando o multipart não existe mais (base para AMB-4 e AMB-5).

### SI-03.4 — Criar a entidade Video e a migration
- **Status:** completed
- **Tests:** npm test 167/167 (29 suítes), test:e2e 52/52, tsc 0
- **Observations:**
  - VideosModule já registrado no AppModule neste SI: com autoLoadEntities, a relação Channel → Video exige a entidade carregada
  - migrations.integration-spec passou a derrubar as tabelas em um único DROP: os DROPs concorrentes entraram em deadlock com a nova FK
  - migration:run, migration:revert (remove tabela e tipo enum) e migration:run executados no banco de desenvolvimento

### SI-03.5 — Implementar o pré-cadastro do vídeo em rascunho
- **Status:** completed
- **Tests:** jest src/videos src/channels 43/43, test:e2e 52/52, tsc 0
- **Observations:**
  - isPgUniqueViolationOnColumn movida para src/common/database/pg-errors.ts, usada por ChannelsService e VideosService
  - Cada tentativa de insert é uma instrução própria (nova transação), por isso não usa SAVEPOINT

### SI-03.6 — Endpoint POST /videos/uploads
- **Status:** completed
- **Tests:** e2e 57/57 (videos-upload-start: 5 cenários), jest src/videos 22/22, tsc 0
- **Observations:**
  - Helpers e2e compartilhados em nestjs-project/test/support/e2e-app.ts

### SI-03.7 — Endpoints de URLs das partes e de status do upload
- **Status:** completed
- **Tests:** e2e 63/63 (videos-upload-parts: 6 cenários), jest src/videos src/storage 43/43, tsc 0
- **Observations:**
  - StorageService passou a expor uploadUrlTtlSeconds

### SI-03.8 — Fila de processamento e conclusão do upload
- **Status:** completed
- **Tests:** npm test 214/214 (37 suítes), test:e2e 70/70 (videos-upload-complete: 7 cenários), tsc 0
- **Observations:**
  - enableOfflineQueue: false sozinho não bastou: com o Redis inalcançável o add do BullMQ fica pendente até a primeira conexão; o producer limita a publicação a 5 s (verificado contra uma porta fechada do serviço redis, rejeição em 5004 ms; coberto por unit com timers falsos)
  - Conexão de producer isolada em src/queue/producer-queue-root.ts; o worker usará a própria

### SI-03.9 — Extrair metadados e thumbnail com FFmpeg
- **Status:** completed
- **Tests:** jest src/videos/processing 23/23 (ffmpeg 5.1.9 real e MinIO), tsc 0
- **Observations:**
  - Entradas HTTP usam -protocol_whitelist, para que um arquivo enviado como playlist não faça o FFmpeg ler arquivos locais
  - Assinaturas das URLs pré-assinadas são removidas das mensagens de erro do process-runner
  - Capa de álbum (attached_pic) não conta como stream de vídeo

### SI-03.10 — Implementar o worker de processamento
- **Status:** completed
- **Tests:** npm test 253/253 (44 suítes), test:e2e 70/70, tsc 0, eslint 0 erros
- **Observations:**
  - Falha definitiva detectada por job.finishedOn, que cobre tentativas esgotadas e stall acima do limite (no BullMQ 5.81.6 o stall fatal vira falha adiada e emite o evento failed)
  - Conexões separadas: producer-queue-root (API) e consumer-queue-root (worker); typeorm-root compartilhado por AppModule e WorkerModule
  - Consumidor isolado em VideoProcessingModule, importado só pelo WorkerModule

### SI-03.11 — Infra: serviço video-worker no Compose
- **Status:** completed
- **Tests:** sem testes (infra); verificação operacional abaixo
- **Observations:**
  - docker compose up -d sobe o video-worker sem loop de reinício; com node_modules/.package-lock.json ausente ele espera, e inicia sozinho quando o arquivo volta (simulação do clone limpo, sem reinstalar dependências)
  - Upload de 140 MB (3 partes) pela API em execução chegou a ready sem comando manual no worker (script do SI-03.14 com --size 140000000)
  - Nome da imagem usa ${COMPOSE_PROJECT_NAME}-nestjs-dev; pull_policy: never no video-worker evita tentativa de download; build 100% em cache

### SI-03.12 — Endpoints públicos de leitura, streaming, download e thumbnail
- **Status:** completed
- **Tests:** npm test 261/261 (45 suítes), test:e2e 77/77 (videos-playback: 7 cenários), tsc 0
- **Observations:**
  - Montagem do Content-Disposition isolada em src/videos/content-disposition.ts; StorageService expõe os TTLs de stream e download; thumbnail usa o TTL de stream

### SI-03.13 — Verificar o fluxo ponta a ponta
- **Status:** completed
- **Tests:** test:e2e 78/78 (videos-pipeline: upload real de 68 MiB em 2 partes até ready, stream 206, download idêntico, thumbnail), tsc 0
- **Observations:**
  - AppModule e WorkerModule sobem no mesmo processo de teste, com a fila streamtube-test

### SI-03.14 — Provar o upload real de 10 GiB
- **Status:** completed
- **Tests:** verificação operacional (abaixo); tsc 0
- **Observations:**
  - Upload real de 10737418240 bytes pela API em execução (build + start:prod) e video-worker: 160 partes, conclusão 202 em 0,8 s, status final ready; objeto no storage com 10737418240 bytes (Content-Range pelo stream e mcli stat, ETag com sufixo -160)
  - Tempos: arquivo gerado em 71,2 s (MP4 faststart completado com uma caixa free, sem arquivo esparso); envio 185,8 s; processamento 1 s; total 187,6 s
  - Memória do processo da API (44 amostras, a cada ~6 s): RSS entre 108 e 185 MB, pico (VmHWM) 220 MB; contêiner entre 96 e 150 MiB; GET / respondeu durante o envio, no máximo em 4 ms. O script rodou em contêiner separado (run --rm)
  - Discos antes: / com 61,27 GB livres (12,196%); disco dos dados e do arquivo de teste com 1385,9 GB livres (35,2%). Mínimos durante: / 12,175%; dados 1365,0 GB (34,7%)
  - Arquivo de teste e objeto de 10 GiB apagados ao final

### SI-03.15 — Atualizar documentação e contrato OpenAPI
- **Status:** completed
- **Tests:** npm test 270/270 (45 suítes), test:e2e 78/78 (8 suítes), openapi-export 18/18, tsc 0, build 0, lint 0 erros e 23 avisos
- **Observations:**
  - openapi.json regenerado com as oito rotas de vídeo
  - CreateUploadDto e RequestPartUrlsDto ganharam @ApiProperty: o export não carrega os metadados do plugin e os corpos saíam vazios (nos DTOs de auth, anteriores à fase, continua assim)
  - O SI foi pausado quando / ficou abaixo de 12% livre, por consumo externo ao projeto; o coordenador fixou o piso em 10% e a execução foi retomada (mínimo durante a DoD: 11,759%)
