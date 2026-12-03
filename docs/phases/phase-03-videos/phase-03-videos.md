---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-03T08:55:53-03:00"
  docs/phases/phase-03-videos/validation.md: "2026-12-03T08:56:11-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-03T08:55:54-03:00"
---

# Fase 03 — Upload e Processamento de Vídeos

## Objective

Entregar, no `nestjs-project/`, o upload de vídeos de até 10 GiB direto para o object storage (sem o arquivo passar pela API), com pré-cadastro como rascunho, processamento automático em um worker separado (metadados, duração e thumbnail), URL única por vídeo, reprodução por streaming e download — com storage, fila e worker subindo pelo Docker Compose.

**Fora de escopo:** telas no `next-frontend/`; edição, categorias, publicação e visibilidade (Fase 04); player e contagem de visualizações (Fase 05); transcodificação; cancelamento de upload e expiração de multipart abandonado (nenhuma capacidade pede; o bootstrap do bucket não cria lifecycle rule, e as partes de um upload abandonado ficam a cargo da limpeza própria do storage); configuração de CORS no bucket para o `PUT` direto do navegador (a interface de vídeo não faz parte da fase).

**Riscos aceitos:**

- Vídeo preso em `processing`: se o enqueue falhar e o dono não chamar a conclusão de novo, não há reconciliação automática (per `phase-03-videos/TD-09`).
- As URLs pré-assinadas dão acesso a quem as tiver até expirarem (per `phase-03-videos/TD-08`).

---

## Step Implementations

### SI-03.1 — Infra: MinIO, Redis, FFmpeg e dependências

**Description:** Prepara os serviços e binários que o restante da fase usa, antes de qualquer código de comportamento.

**Technical actions:**

1. Instalar `ffmpeg` (pacote Debian) em `nestjs-project/Dockerfile.dev`, no trecho executado como root, antes de `USER node`, com `apt-get update && apt-get install -y --no-install-recommends` e `rm -rf /var/lib/apt/lists/*` (per `phase-03-videos/TD-06`)
2. Adicionar ao `compose.yaml` o serviço `minio` com a imagem `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` (`server /data --console-address :9001`, portas 9000/9001, volume nomeado, credenciais de desenvolvimento, healthcheck `mcli ready local`, comprovado na imagem antes da implementação) (per `phase-03-videos/TD-04`)
3. Adicionar o serviço `redis` (`redis:8-alpine`, `--maxmemory-policy noeviction`, healthcheck `redis-cli ping`) e incluir `minio` e `redis` no `depends_on` do `nestjs-api` com `service_healthy` (per `phase-03-videos/TD-01`)
4. Instalar `@nestjs/bullmq@^11.0.4`, `bullmq@^5`, `@aws-sdk/client-s3@^3` e `@aws-sdk/s3-request-presigner@^3`; registrar as versões resolvidas em `library-refs.md` e conferir nos tipos instalados as APIs ali listadas (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`)
5. Atualizar `.claude/skills/testing-guide-nestjs-project/references/external-systems.md`: nesta fase o storage é testado contra o MinIO real do Compose e a fila contra o Redis real (BullMQ, com prefixo próprio de teste) (resolve IC-1)

**Tests:** _(empty — Infra)_

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `mailpit`, `minio`, `redis` e `nestjs-api` em execução, com `minio` e `redis` saudáveis
- `docker compose exec nestjs-api ffmpeg -version` e `ffprobe -version` saem com código 0
- `docker compose exec redis redis-cli config get maxmemory-policy` retorna `noeviction`
- A suíte existente continua com o mesmo resultado da baseline registrada

---

### SI-03.2 — Configurar storage, fila e ambiente de teste

**Description:** Cria os namespaces de configuração e isola os testes do ambiente em execução.

**Technical actions:**

1. Criar `src/config/storage.config.ts` (`registerAs('storage')`): `S3_ENDPOINT` (default `http://minio:9000`), `S3_PUBLIC_ENDPOINT` (ausente → `S3_ENDPOINT`), `S3_REGION` (`us-east-1`), `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` (`streamtube`), TTLs `S3_UPLOAD_URL_TTL_SECONDS` (3600), `S3_STREAM_URL_TTL_SECONDS` (14400), `S3_DOWNLOAD_URL_TTL_SECONDS` (3600); defaults iguais às credenciais de desenvolvimento do Compose (per `phase-03-videos/TD-03`)
2. Criar `src/config/queue.config.ts` (`registerAs('queue')`): `REDIS_HOST` (`redis`), `REDIS_PORT` (6379), `QUEUE_PREFIX` (`streamtube`) (per `phase-03-videos/TD-01`)
3. Estender `src/config/env.validation.ts` com as variáveis acima, todas com default, carregar os dois configs no `AppModule` e documentá-las em `.env.example` (`S3_PUBLIC_ENDPOINT=http://localhost:9000`)
4. Criar `src/test/jest-env.ts`, incluído em `setupFiles` depois de `dotenv/config` nas duas configs do Jest: força `S3_PUBLIC_ENDPOINT = S3_ENDPOINT`, `QUEUE_PREFIX=streamtube-test` e `S3_BUCKET=streamtube-test` (per `phase-03-videos/TD-05`)
5. Definir `"maxWorkers": 1` no Jest de `package.json` e em `test/jest-e2e.json` (resolve DG-2)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `storageConfig` | Unit: defaults e fallback do endpoint público | `src/config/storage.config.spec.ts` |
| `queueConfig` | Unit: defaults e coerção da porta | `src/config/queue.config.spec.ts` |
| `envValidationSchema` | Integration: aceita ambiente sem as variáveis novas | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** SI-03.1 — serviços e libs disponíveis

**Acceptance criteria:**

- A aplicação sobe com um `.env` sem nenhuma das variáveis novas
- Sem `S3_PUBLIC_ENDPOINT`, o endpoint público é igual a `S3_ENDPOINT`
- Dentro do Jest, o prefixo de fila e o bucket diferem dos usados pelo ambiente em execução
- `npm test` roda as suítes em série sem precisar de `--runInBand` na linha de comando

---

### SI-03.3 — Implementar o StorageService

**Description:** Concentra todo o acesso ao object storage em um módulo próprio, usado pela API e pelo worker.

**Technical actions:**

1. Criar `src/storage/storage.module.ts` com dois `S3Client` (interno e de assinatura pública), `forcePathStyle: true`, `requestChecksumCalculation` e `responseChecksumValidation` em `WHEN_REQUIRED` (per `phase-03-videos/TD-03`)
2. Criar `src/storage/storage.service.ts` — garantia do bucket no `onModuleInit` (`HeadBucket`, depois `CreateBucket`, tolerando a corrida entre API e worker); bucket sem política pública
3. Implementar o multipart: criar, assinar `UploadPart` (cliente público), listar partes com paginação, completar (ordenado por `PartNumber`) e abortar (per `phase-03-videos/TD-02`)
4. Implementar `headObject`, `putObject`, `deleteObject` e URL de `GetObject` pré-assinada, com escolha explícita entre endpoint interno (worker) e público (cliente) e `Content-Disposition` opcional (per `phase-03-videos/TD-06`, `phase-03-videos/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration (MinIO real): multipart de 2 partes enviado por `fetch` nas URLs assinadas, listagem, conclusão, tamanho, abort | `src/storage/storage.service.integration-spec.ts` |
| `StorageService` | Integration: `Range` na URL de leitura devolve 206; objeto sem assinatura devolve 403; disposition `attachment` | `src/storage/storage-urls.integration-spec.ts` |
| `StorageModule` | Unit: compilação do módulo | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2 — configuração de storage

**Acceptance criteria:**

- Em um MinIO vazio, o bucket passa a existir depois da inicialização do módulo; inicializar de novo não falha
- Um multipart cujas partes são enviadas por `PUT` nas URLs assinadas gera um objeto com o tamanho igual à soma das partes
- `GET` com `Range: bytes=0-99` na URL de leitura responde `206` com 100 bytes
- Acessar o objeto sem assinatura responde `403`

---

### SI-03.4 — Criar a entidade Video e a migration

**Description:** Persiste o vídeo ligado ao canal, com o ciclo de status e os metadados.

**Technical actions:**

1. Criar `src/videos/entities/video.entity.ts` e o enum `VideoStatus` conforme `### Data Model` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-09`)
2. Declarar o lado `@OneToMany` em `Channel`
3. Gerar a migration `CreateVideos` pelo CLI (`npm run migration:generate`), revisar `up`/`down` (tabela, tipo enum, índices, FK) e executá-la
4. Atualizar `src/test/create-test-data-source.ts` (`cleanAllTables` apaga `videos` antes de `channels`) e `src/database/migrations.integration-spec.ts` (tabela gerenciada, contagem e ordem de reversão)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: defaults, unicidade de `public_id`, FK de canal, cascade, `bigint` lido como número | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration: aplica e reverte incluindo `videos` | `src/database/migrations.integration-spec.ts` |

**Dependencies:** SI-03.2 — suítes em série

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos`; `migration:revert` a remove junto com o tipo enum
- Inserir um vídeo sem `status` resulta em `draft`
- Um segundo vídeo com o mesmo `public_id` viola a constraint única
- Inserir vídeo com `channel_id` inexistente falha; apagar o canal apaga seus vídeos
- `size_bytes = 10737418240` é gravado e lido sem perda

---

### SI-03.5 — Implementar o pré-cadastro do vídeo em rascunho

**Description:** Regra de negócio do início do upload: canal do usuário, identificador único, multipart no storage e registro `draft`.

**Technical actions:**

1. Adicionar `findByUserId` ao `ChannelsService`; o módulo de vídeos não consulta canais por conta própria (resolve DG-1)
2. Criar `src/videos/public-id.ts` — 8 bytes de `node:crypto` em base64url (per `phase-03-videos/TD-07`)
3. Criar `src/videos/videos.exceptions.ts` com as exceções do `### Error Catalog`, estendendo `DomainException` (per `phase-02-auth/TD-07`)
4. Criar `src/videos/videos.service.ts` com `createUpload`: valida o canal, gera `id` e chave, abre o multipart, insere o `draft`; em violação única de `public_id` tenta de novo com outro id em nova transação/SAVEPOINT (limite de 5); se o insert falhar de vez, aborta o multipart (per `phase-03-videos/TD-02`, `phase-03-videos/TD-07`)
5. Criar `src/videos/videos.module.ts` (importa `TypeOrmModule.forFeature([Video])`, `ChannelsModule`, `StorageModule`) e registrá-lo no `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generatePublicId` | Unit: tamanho, alfabeto, variação | `src/videos/public-id.spec.ts` |
| `VideosService.createUpload` | Unit: colisão, limite de tentativas, abort quando o insert falha, título default | `src/videos/videos.service.spec.ts` |
| `VideosService.createUpload` | Integration (DB + MinIO): grava `draft` ligado ao canal com multipart existente | `src/videos/videos.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration | `src/channels/channels.service.integration-spec.ts` |
| `VideosModule` | Unit: compilação | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.3, SI-03.4

**Acceptance criteria:**

- Criar um upload grava um vídeo `draft` no canal do usuário, com `upload_id` e `storage_key = videos/{id}/original`
- Sem título informado, o título é o nome do arquivo sem extensão
- Uma colisão de `public_id` resulta em vídeo criado com outro identificador
- Se a gravação falhar, não resta multipart aberto no storage para aquela chave

---

### SI-03.6 — Endpoint POST /videos/uploads

**Route:** POST /videos/uploads
**Test Specs:** see `nestjs-project/specs/videos-upload-start.plan.md`
**Authorization:** Autenticado

**Description:** Expõe o início do upload sem receber nenhum byte do arquivo.

**Technical actions:**

1. Criar `src/videos/dto/create-upload.dto.ts` com as validações de `### API Contracts` → `POST /videos/uploads` (per `phase-02-auth/TD-06`)
2. Criar `src/videos/videos.controller.ts` com `@CurrentUser()` e a rota respondendo `201`, com `@SkipThrottle()` na rota (e em cada rota autenticada do dono criada depois), nunca no controller inteiro (resolve IC-2)
3. Criar o DTO de resposta e documentar com `@nestjs/swagger` (`@ApiBearerAuth('access-token')`, `ApiErrorEnvelope`) (per `openapi-docs-nestjs/TD-01`)

**Tests:**

_(empty — controller coberto só por E2E, autorado a partir do spec de `/plan-test-specs`)_

**Dependencies:** SI-03.5

**Acceptance criteria:**

- `POST /videos/uploads` autenticado com corpo válido retorna `201` com `publicId` de 11 caracteres, `url`, `status: "draft"`, `partSize: 67108864` e `partCount`
- Com `sizeBytes: 10737418240` retorna `201` e `partCount: 160`
- Com `sizeBytes: 10737418241`, `sizeBytes: 0` ou `contentType: "image/png"` retorna `400 VALIDATION_ERROR`
- Sem token retorna `401`
- Onze chamadas seguidas em menos de um minuto não recebem `429`

---

### SI-03.7 — Endpoints de URLs das partes e de status do upload

**Route:** POST /videos/:publicId/upload/parts · GET /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Dono do canal

**Description:** Permite ao dono enviar as partes direto ao storage, retomar um upload interrompido e acompanhar o status.

**Technical actions:**

1. Implementar em `VideosService` a busca do vídeo do dono (`VIDEO_NOT_FOUND` para inexistente ou de outro canal) e o cálculo de `partCount` (per `phase-03-videos/TD-02`)
2. Implementar `createPartUrls` (somente `draft` com multipart aberto; valida `partNumber <= partCount`) e `getUploadStatus` (lista partes do storage quando `draft`). `draft` com multipart já finalizado: o status informa todas as partes como enviadas (tamanhos derivados do objeto) e o pedido de URLs responde `409 INVALID_UPLOAD_STATE`; sem multipart nem objeto: status sem partes e pedido de URLs `409 INVALID_UPLOAD_STATE` (resolve AMB-4)
3. Criar `src/videos/dto/request-part-urls.dto.ts` e os DTOs de resposta
4. Adicionar as duas rotas ao controller, documentadas conforme `### API Contracts`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (partes/status) | Unit: propriedade, status, limites | `src/videos/videos.service.spec.ts` |
| `VideosService` (partes/status) | Integration (DB + MinIO): parte enviada aparece em `uploadedParts` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- `POST /videos/:publicId/upload/parts` com `[1,2]` retorna `200` com duas URLs apontando para `S3_PUBLIC_ENDPOINT`, e `PUT` nelas responde `200`
- Parte acima de `partCount` retorna `400 INVALID_PART_NUMBER`; mais de 20 itens retorna `400 VALIDATION_ERROR`
- Vídeo de outro usuário retorna `404 VIDEO_NOT_FOUND` nas duas rotas
- Vídeo fora de `draft` retorna `409 INVALID_UPLOAD_STATE` ao pedir URLs
- `GET /videos/:publicId/upload` lista as partes já enviadas com o tamanho de cada uma
- Com o multipart já finalizado e o vídeo ainda `draft`, o status lista todas as partes e o pedido de URLs responde `409 INVALID_UPLOAD_STATE`, sem `500`

---

### SI-03.8 — Fila de processamento e conclusão do upload

**Route:** POST /videos/:publicId/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Dono do canal

**Description:** Fecha o multipart, confere o arquivo e publica o job de processamento.

**Technical actions:**

1. Registrar `BullModule.forRootAsync` (conexão e prefixo de `queueConfig`) no `AppModule` e `registerQueue('video-processing')` no `VideosModule` (per `phase-03-videos/TD-01`)
2. Criar `src/videos/processing/video-processing.queue.ts` (nome, payload, opções do job conforme `### Events/Messages`) e `video-processing.producer.ts`
3. Implementar `completeUpload`: lista as partes; exige 1..`partCount` e soma igual a `size_bytes`; completa o multipart (se o multipart já foi finalizado, segue a partir do objeto confirmado por `headObject`; sem objeto, `UPLOAD_INCOMPLETE`); recusa do storage (`EntityTooSmall`, `InvalidPart`, `InvalidPartOrder`) vira `UPLOAD_INVALID_PARTS` e o vídeo continua `draft`; confere o tamanho do objeto final e o limite — objeto divergente é apagado e o vídeo passa a `failed` (per `phase-03-videos/TD-02`; resolve AMB-4, AMB-5)
4. Transição condicional `draft → processing` antes do enqueue; falha do enqueue propaga o erro e o vídeo **permanece** `processing`; chamada em `processing` apenas recoloca o job. O producer falha rápido quando o Redis está fora, sem deixar a requisição pendurada (per `phase-03-videos/TD-09`)
5. Adicionar a rota `202` ao controller, documentada

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: incompleto, divergência, multipart já finalizado, partes recusadas pelo storage, falha de enqueue, estados | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration (DB + MinIO + Redis): job na fila com `{ videoId }`, sem duplicar na segunda chamada; parte não final menor que 5 MiB; multipart já finalizado | `src/videos/videos-complete.integration-spec.ts` |
| `VideoProcessingProducer` | Integration (Redis): `jobId`, tentativas e backoff | `src/videos/processing/video-processing.producer.integration-spec.ts` |

**Dependencies:** SI-03.7

**Acceptance criteria:**

- Com todas as partes enviadas, `POST .../upload/complete` retorna `202` com `status: "processing"`, o objeto existe no storage e há um job `{ videoId }`
- Com parte faltando retorna `409 UPLOAD_INCOMPLETE` e o vídeo continua `draft`
- Com soma divergente do declarado retorna `409 UPLOAD_SIZE_MISMATCH` e o vídeo continua `draft`
- Segunda chamada em `processing` retorna `202` e continua havendo um único job
- Em `ready` ou `failed` retorna `409 INVALID_UPLOAD_STATE`
- Se o enqueue falhar, o vídeo fica `processing` e uma nova chamada responde `202` com o job na fila
- Uma parte não final menor que 5 MiB (soma correta) retorna `409 UPLOAD_INVALID_PARTS` e o vídeo continua `draft`

---

### SI-03.9 — Extrair metadados e thumbnail com FFmpeg

**Description:** Isola a execução de `ffprobe`/`ffmpeg` em um serviço testável contra os binários reais.

**Technical actions:**

1. Criar `src/videos/processing/process-runner.ts` — `execFile`/`spawn` com array de argumentos (nunca shell), timeout (ffprobe 120 s, ffmpeg 300 s) e limite de saída (per `phase-03-videos/TD-06`)
2. Criar `src/videos/processing/media.service.ts` com `probe(url)`: `ffprobe -print_format json -show_format -show_streams`, mapeando duração, dimensões, codecs, container e bit rate; sem stream de vídeo ou saída ilegível → `InvalidMediaError`; falha de rede/timeout → erro transitório (resolve AMB-2)
3. Implementar `extractThumbnail(url, duração, destino)`: quadro em 10% da duração, JPEG com 1280 px de largura (per `phase-03-videos/TD-06`)
4. Criar `src/test/video-fixtures.ts` — gera vídeos curtos com `ffmpeg -f lavfi` em diretório temporário (com áudio, sem áudio, só áudio, lixo binário), sem binário versionado

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Mapeamento do `ffprobe` | Unit: JSON → metadados, sem stream de vídeo, sem áudio, campos ausentes | `src/videos/processing/media.mapper.spec.ts` |
| `MediaService` | Integration (ffmpeg real): metadados e thumbnail de fixtures; arquivo inválido | `src/videos/processing/media.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg na imagem; SI-03.2 — `jest-env`; SI-03.3 — `StorageService` e URL pré-assinada interna

**Acceptance criteria:**

- Para um fixture de 4 s e 320×240, a duração fica entre 3,9 s e 4,1 s e largura/altura são 320 e 240
- A thumbnail gerada é um JPEG de 1280 px de largura
- Vídeo sem faixa de áudio resulta em `audioCodec` nulo, sem erro
- Arquivo só de áudio ou lixo binário é classificado como mídia inválida
- A leitura funciona a partir de uma URL pré-assinada interna, sem baixar o objeto para um arquivo local

---

### SI-03.10 — Implementar o worker de processamento

**Description:** Consome o job, processa o vídeo e grava o resultado ou a falha no banco.

**Technical actions:**

1. Criar `src/videos/processing/video-processing.service.ts`: ignora vídeo inexistente ou fora de `processing`; assina a URL interna; `probe`; thumbnail em diretório temporário (removido em `finally`); `putObject`; transição condicional para `ready` com os metadados (per `phase-03-videos/TD-06`, `phase-03-videos/TD-09`)
2. Criar `src/videos/processing/video.processor.ts` (`@Processor` + `WorkerHost`, concorrência 1): mídia inválida → `failed`/`INVALID_MEDIA` e `UnrecoverableError`; demais erros são relançados (per `phase-03-videos/TD-01`)
3. Em `@OnWorkerEvent('failed')`, quando não houver mais tentativas (inclusive stall acima do limite), marcar `failed`/`PROCESSING_FAILED` de forma condicional, sem sobrescrever `INVALID_MEDIA`
4. Criar `src/worker.module.ts` (config, TypeORM, `BullModule`, `StorageModule`, processor) e `src/worker.ts` com `createApplicationContext` e `enableShutdownHooks` (per `phase-03-videos/TD-05`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: caminhos de decisão | `src/videos/processing/video-processing.service.spec.ts` |
| `VideoProcessor` | Unit: classificação de erro e esgotamento de tentativas | `src/videos/processing/video.processor.spec.ts` |
| `WorkerModule` | Integration (DB + Redis + MinIO + ffmpeg): job real leva a `ready`; inválido leva a `failed`; objeto ausente esgota tentativas | `src/worker.module.integration-spec.ts` |
| Stall | Integration (Redis): job abandonado acima de `maxStalledCount` termina em `failed` | `src/videos/processing/video-stalled.integration-spec.ts` |

**Dependencies:** SI-03.8, SI-03.9

**Acceptance criteria:**

- Um job para um vídeo válido leva a `ready`, com duração, dimensões, codecs, container e `thumbnail_key` gravados, e o JPEG presente no storage
- Um arquivo que não é vídeo leva a `failed`/`INVALID_MEDIA` em uma única tentativa
- Uma falha transitória persistente é tentada 3 vezes e termina em `failed`/`PROCESSING_FAILED`
- Reprocessar o job de um vídeo `ready` não altera o registro
- O `AppModule` não registra nenhum consumidor da fila

---

### SI-03.11 — Infra: serviço video-worker no Compose

**Description:** Faz o worker subir junto com o restante do backend.

**Technical actions:**

1. Adicionar o script `start:worker` ao `package.json` (`ts-node -r tsconfig-paths/register src/worker.ts`), sem escrever em `dist/` (resolve AMB-3)
2. Adicionar ao `compose.yaml` o serviço `video-worker`: mesma imagem do `nestjs-api` (nome declarado em `image:` nos dois serviços, construída uma só vez pelo `nestjs-api`) e mesmo volume, `depends_on` com `db`, `redis` e `minio` saudáveis, comando que espera `node_modules/.package-lock.json` e então executa `start:worker`, `restart: unless-stopped` (per `phase-03-videos/TD-05`)

**Tests:** _(empty — Infra)_

**Dependencies:** SI-03.10

**Acceptance criteria:**

- Em um clone limpo, `docker compose up -d` seguido de `npm install` e `migration:run` no `nestjs-api` deixa o `video-worker` em execução, sem loop de reinício
- Concluir um upload pela API em execução leva o vídeo a `ready` sem nenhum comando manual no worker

---

### SI-03.12 — Endpoints públicos de leitura, streaming, download e thumbnail

**Route:** GET /videos/:publicId · GET /videos/:publicId/stream · GET /videos/:publicId/download · GET /videos/:publicId/thumbnail
**Test Specs:** see `nestjs-project/specs/videos-playback.plan.md`
**Authorization:** Anônimo

**Description:** Entrega a URL única do vídeo, a reprodução por Range e o download, sem bytes de vídeo pela API.

**Technical actions:**

1. Implementar em `VideosService` a busca pública, que só devolve vídeos `ready` (resolve AMB-1)
2. Implementar as URLs de stream, download e thumbnail com os TTLs de `storageConfig`; sanitizar o nome no `Content-Disposition` (per `phase-03-videos/TD-08`)
3. Criar o DTO de resposta pública, sem expor `id`, chaves de storage ou `upload_id`
4. Adicionar as quatro rotas ao controller com `@Public()` e `@Throttle` de 300 requisições / 60 s; as três rotas de arquivo respondem `302` com `Cache-Control: no-store`; documentar (per `phase-02-auth/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService` (leitura) | Unit: filtro de status, sanitização do nome (acentos, aspas, quebra de linha) | `src/videos/videos.service.spec.ts` |
| `VideosService` (leitura) | Integration: URLs válidas contra o MinIO; `Content-Disposition` de nome com acento e aspas | `src/videos/videos-playback.integration-spec.ts` |

**Dependencies:** SI-03.8 — vídeos completados; SI-03.3 — URLs assinadas

**Acceptance criteria:**

- `GET /videos/:publicId` de vídeo `ready` retorna `200` com os metadados, sem token, e sem campos internos
- `GET /videos/:publicId/stream` retorna `302`; seguir o `Location` com `Range: bytes=0-1023` retorna `206` com `Content-Range`
- `GET /videos/:publicId/download` retorna `302` cujo destino responde com `Content-Disposition: attachment` e o conteúdo íntegro
- `GET /videos/:publicId/thumbnail` retorna `302` cujo destino responde `image/jpeg`
- As quatro rotas retornam `404 VIDEO_NOT_FOUND` para identificador inexistente e para vídeos `draft`, `processing` ou `failed`

---

### SI-03.13 — Verificar o fluxo ponta a ponta

**Description:** Prova o ciclo completo com infraestrutura real e mais de uma parte.

**Technical actions:**

1. Criar `test/videos-pipeline.e2e-spec.ts`: sobe `AppModule` e `WorkerModule`, faz upload multipart real com mais de uma parte (> 64 MiB), conclui, espera `ready` e verifica stream (`206`), download e thumbnail (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Pipeline de vídeo | E2E (DB + Redis + MinIO + ffmpeg) | `test/videos-pipeline.e2e-spec.ts` |

**Dependencies:** SI-03.11, SI-03.12

**Acceptance criteria:**

- Um upload com mais de uma parte chega a `ready` e é reproduzido com `206`
- O download devolve bytes idênticos aos enviados

---

### SI-03.14 — Provar o upload real de 10 GiB

**Description:** Prova o entregável no tamanho máximo, pela API e pelo worker em execução.

**Technical actions:**

1. Criar `src/scripts/verify-large-upload.ts`: percorre o contrato pela API em execução enviando um arquivo de 10737418240 bytes parte a parte, em fluxo (sem carregar o arquivo em memória); o arquivo é um MP4 válido com `faststart` completado até o tamanho exato; se o `ffprobe` recusar o preenchimento, usar um vídeo gerado de tamanho equivalente e registrar
2. Antes de rodar, medir o espaço livre do disco que guarda os dados do storage (25 GiB ou mais e mais de 15% livre) e do disco `/` (12% livre ou mais durante todo o teste); o arquivo de teste e os dados do storage ficam fora de `/` (resolve AMB-6)
3. Rodar uma vez e registrar no `progress.md` tempo total, status final, memória do `nestjs-api` durante o envio e tamanho do objeto; apagar depois o arquivo de teste e o objeto

**Tests:** _(empty — verificação operacional, registrada no `progress.md`)_

**Dependencies:** SI-03.13

**Acceptance criteria:**

- Um upload real de 10737418240 bytes é concluído com `202`, e o objeto no storage tem exatamente esse tamanho
- Durante o envio, a API continua respondendo e sua memória não cresce proporcionalmente ao arquivo (medições registradas no `progress.md`)
- Ao final, o arquivo de teste e o objeto de 10 GiB não existem mais

---

### SI-03.15 — Atualizar documentação e contrato OpenAPI

**Description:** Deixa a documentação coerente com o código entregue.

**Technical actions:**

1. Regenerar `nestjs-project/openapi.json` (`npm run openapi:export`)
2. Atualizar o `CLAUDE.md` raiz: fila decidida (BullMQ/Redis), worker, storage e uma seção de vídeos com fluxo, status e rotas, conferida contra o código
3. Atualizar `nestjs-project/CLAUDE.md`: serviços novos, portas, comandos do worker, variáveis, verificação de prontidão de `minio` e `redis`, e a nota de execução em série
4. Atualizar `docs/diagrams/software-arch.mermaid` onde a fila aparece como `TBD`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Contrato OpenAPI | Integration: rotas de vídeo presentes e rotas do dono com segurança `access-token` | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.14

**Acceptance criteria:**

- `openapi.json` versionado contém as oito rotas de `### API Contracts`
- Cada rota, variável, serviço e comando citado nos dois `CLAUDE.md` existe no código ou no `compose.yaml`
- `npm test`, `npm run test:e2e`, `npx tsc --noEmit` e `npm run lint` saem com código 0

---

## Technical Specifications

### Data Model

#### Video (tabela `videos`)

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK; gerado pela aplicação (`randomUUID`) para compor a chave do objeto antes do insert |
| public_id | varchar(11) | unique, not null — base64url de 8 bytes aleatórios (per `phase-03-videos/TD-07`) |
| channel_id | uuid | FK → `channels.id`, not null |
| title | varchar(255) | not null; default de negócio: nome do arquivo sem extensão |
| status | enum `videos_status_enum` | `draft` \| `processing` \| `ready` \| `failed`; not null, default `draft` (per `phase-03-videos/TD-09`) |
| original_filename | varchar(255) | not null |
| content_type | varchar(127) | not null |
| size_bytes | bigint | not null — tamanho declarado e depois conferido; transformer para `number` |
| storage_key | varchar(255) | not null — `videos/{id}/original` (per `phase-03-videos/TD-03`) |
| upload_id | varchar(1024) | not null — id do multipart upload no storage |
| thumbnail_key | varchar(255) | nullable — `videos/{id}/thumbnail.jpg` |
| duration_seconds | double precision | nullable até `ready` |
| width | integer | nullable |
| height | integer | nullable |
| video_codec | varchar(64) | nullable |
| audio_codec | varchar(64) | nullable (vídeo sem áudio é válido) |
| container_format | varchar(127) | nullable |
| bit_rate | bigint | nullable; transformer para `number` |
| processing_error | varchar(64) | nullable — preenchido só em `failed` |
| created_at | timestamp | not null, default now() — mesmo tipo das entidades da Fase 02 |
| updated_at | timestamp | not null, default now() |

**Relations:** `Channel` has many `Video` (one-to-many, os dois lados declarados); `Video` many-to-one `Channel`, `onDelete: CASCADE`.

**Indexes:** unique em `public_id`; índice em `channel_id`.

**Transições de status** (todas com `UPDATE ... WHERE status = <esperado>`):

| De | Para | Quem |
|----|------|------|
| (novo) | draft | API — início do upload |
| draft | processing | API — conclusão do upload |
| draft | failed | API — objeto final diverge do tamanho declarado ou excede o limite (`UPLOAD_SIZE_MISMATCH`) |
| processing | ready | worker — metadados e thumbnail gravados |
| processing | failed | worker — mídia inválida ou tentativas esgotadas |

### API Contracts

Prefixo `videos`. Rotas autenticadas do dono com `@SkipThrottle()`; rotas anônimas com limite de 300 requisições / 60 s por IP (`429` acima disso) (per `phase-02-auth/TD-08`, revisões de 2026-12-03). Erros no envelope `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Constantes: `MAX_VIDEO_SIZE_BYTES = 10737418240`, `UPLOAD_PART_SIZE_BYTES = 67108864`, `MAX_PART_URLS_PER_REQUEST = 20` (per `phase-03-videos/TD-02`).

#### POST /videos/uploads (SI-03.6)

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- fileName: string, required — 1 a 255 caracteres
- contentType: string, required — começa com `video/`, máx. 127
- sizeBytes: integer, required — mín. 1, máx. 10737418240
- title: string, optional — 1 a 255; ausente → nome do arquivo sem extensão

**Response 201:**
- publicId: string (11 caracteres)
- url: string — `{APP_URL}/videos/{publicId}`
- status: `"draft"`
- title: string
- partSize: number — 67108864
- partCount: number — `ceil(sizeBytes / partSize)`, máx. 160

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido
- 401: sem token válido
- 404 CHANNEL_NOT_FOUND: usuário autenticado sem canal

---

#### POST /videos/:publicId/upload/parts (SI-03.7)

**Request headers:**
- Authorization: Bearer {access_token}

**Request body:**
- partNumbers: integer[], required — 1 a 20 itens, únicos, cada um ≥ 1

**Response 200:**
- parts: `{ partNumber: number, url: string }[]` — URL pré-assinada de `UploadPart` no host `S3_PUBLIC_ENDPOINT`
- expiresInSeconds: number

**Error responses:**
- 400 VALIDATION_ERROR: lista vazia, com mais de 20 itens, repetidos ou não inteiros
- 400 INVALID_PART_NUMBER: número maior que `partCount`
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: inexistente ou de outro canal
- 409 INVALID_UPLOAD_STATE: status diferente de `draft`, ou multipart já finalizado ou inexistente

O cliente envia cada parte com `PUT {url}`; todas têm `partSize` bytes, exceto a última.

---

#### GET /videos/:publicId/upload (SI-03.7)

**Request headers:**
- Authorization: Bearer {access_token}

**Response 200:**
- publicId: string
- status: `"draft" | "processing" | "ready" | "failed"`
- partSize: number
- partCount: number
- uploadedParts: `{ partNumber: number, sizeBytes: number }[]` — lido do storage quando `draft`; vazio nos demais status (permite retomar o upload). Com o multipart já finalizado, lista todas as partes (nada a reenviar: chamar a conclusão)
- processingError: `"INVALID_MEDIA" | "PROCESSING_FAILED" | "UPLOAD_SIZE_MISMATCH" | null`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: inexistente ou de outro canal

---

#### POST /videos/:publicId/upload/complete (SI-03.8)

**Request headers:**
- Authorization: Bearer {access_token}

**Request body:** nenhum — os ETags são lidos do storage pela API (per `phase-03-videos/TD-02`).

**Response 202:**
- publicId: string
- status: `"processing"`

**Error responses:**
- 401: sem token válido
- 404 VIDEO_NOT_FOUND: inexistente ou de outro canal
- 409 UPLOAD_INCOMPLETE: falta alguma parte de 1 a `partCount`, ou não há multipart nem objeto
- 409 UPLOAD_INVALID_PARTS: o storage recusa a conclusão (parte não final menor que 5 MiB, ETag inválido ou ordem inválida); o vídeo permanece `draft`
- 409 UPLOAD_SIZE_MISMATCH: soma das partes difere de `sizeBytes`; o vídeo permanece `draft` e as partes podem ser reenviadas
- 409 INVALID_UPLOAD_STATE: status `ready` ou `failed`

Chamada repetida com status `processing` responde 202 e recoloca o mesmo job (deduplicado por `jobId`). Se o enqueue falhar, a resposta é `5xx` e o vídeo permanece `processing`.

---

#### GET /videos/:publicId (SI-03.12)

**Response 200:**
- publicId, title, url: string
- status: `"ready"`
- durationSeconds: number
- width, height: number
- videoCodec: string
- audioCodec: string | null
- containerFormat: string
- bitRate: number | null
- sizeBytes: number
- createdAt: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente ou status diferente de `ready`

---

#### GET /videos/:publicId/stream (SI-03.12)

**Response 302:** `Location` = URL pré-assinada de `GetObject` do original. O storage atende `Range` com `206 Partial Content` (per `phase-03-videos/TD-08`). `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente ou status diferente de `ready`

---

#### GET /videos/:publicId/download (SI-03.12)

**Response 302:** `Location` = URL pré-assinada com `response-content-disposition=attachment; filename=...` (nome original sanitizado, com a forma `filename*` para caracteres não ASCII). `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente ou status diferente de `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.12)

**Response 302:** `Location` = URL pré-assinada do JPEG. `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: inexistente ou status diferente de `ready`

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos/uploads | ✗ (401) | ✓ (no próprio canal) | ✓ |
| POST /videos/:publicId/upload/parts | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId/upload | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/:publicId/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId | ✓ só `ready` | ✓ só `ready` | ✓ só `ready` |
| GET /videos/:publicId/stream | ✓ só `ready` | ✓ só `ready` | ✓ só `ready` |
| GET /videos/:publicId/download | ✓ só `ready` | ✓ só `ready` | ✓ só `ready` |
| GET /videos/:publicId/thumbnail | ✓ só `ready` | ✓ só `ready` | ✓ só `ready` |

Owner = usuário cujo canal (obtido via `ChannelsService`) é o `channel_id` do vídeo. Não-dono recebe `404 VIDEO_NOT_FOUND`, igual a inexistente. Rotas públicas usam `@Public()`.

### Error Catalog

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VALIDATION_ERROR | 400 | DTO inválido (filtro existente) |
| INVALID_PART_NUMBER | 400 | Parte maior que `partCount` |
| CHANNEL_NOT_FOUND | 404 | Usuário autenticado sem canal |
| VIDEO_NOT_FOUND | 404 | Vídeo inexistente, de outro canal (rotas do dono) ou não `ready` (rotas públicas) |
| INVALID_UPLOAD_STATE | 409 | Operação de upload em status que não a admite |
| UPLOAD_INCOMPLETE | 409 | Conclusão com partes faltando |
| UPLOAD_SIZE_MISMATCH | 409 | Soma das partes (ou objeto final) difere do tamanho declarado |
| UPLOAD_INVALID_PARTS | 409 | O storage recusa o `CompleteMultipartUpload` (`EntityTooSmall`, `InvalidPart`, `InvalidPartOrder`) |

**Erros de processamento** (não são HTTP; ficam em `videos.processing_error`):

| Código | Trigger |
|--------|---------|
| INVALID_MEDIA | `ffprobe` não lê o arquivo ou não há stream de vídeo — sem nova tentativa |
| PROCESSING_FAILED | Falha transitória que esgotou as 3 tentativas, ou job perdido por stall |
| UPLOAD_SIZE_MISMATCH | Objeto final, já completado, diverge do tamanho declarado ou excede o limite |

### Events/Messages

#### video-processing (job `process-video`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer`, chamado por `VideosService.completeUpload` (per `phase-03-videos/TD-09`)
**Consumer:** `VideoProcessor`, registrado somente no `WorkerModule` (per `phase-03-videos/TD-05`)
**Trigger:** conclusão do upload multipart, depois da transição `draft → processing`
**Delivery semantics:** at-least-once; o consumidor é idempotente (vídeo fora de `processing` é ignorado) (per `phase-03-videos/TD-01`)
**Job options:** `jobId = videoId`; `attempts: 3`; `backoff: { type: 'exponential', delay: 5000 }`; `removeOnComplete: true`; `removeOnFail: true` (permite recolocar o mesmo `jobId`); concorrência do worker 1; prefixo `QUEUE_PREFIX`

---


## Dependency Map

```
SI-03.1 (root — serviços, FFmpeg, libs)
└── SI-03.2 — configuração e ambiente de teste
    ├── SI-03.3 — StorageService
    │   └── SI-03.9 — MediaService (depende de SI-03.1 + SI-03.2 + SI-03.3)
    └── SI-03.4 — entidade e migration
        └── SI-03.5 — pré-cadastro (depende de SI-03.3 + SI-03.4)
            └── SI-03.6 — POST /videos/uploads
                └── SI-03.7 — partes e status
                    └── SI-03.8 — fila e conclusão

SI-03.10 — worker (depende de SI-03.8 + SI-03.9)
└── SI-03.11 — video-worker no Compose

SI-03.12 — rotas públicas (depende de SI-03.8 + SI-03.3)

SI-03.13 — ponta a ponta (depende de SI-03.11 + SI-03.12)
└── SI-03.14 — upload real de 10 GiB
    └── SI-03.15 — documentação e OpenAPI
```

---

## Deliverables

- [ ] SI-03.1 — Infra: MinIO, Redis, FFmpeg e dependências
- [ ] SI-03.2 — Configurar storage, fila e ambiente de teste
- [ ] SI-03.3 — Implementar o StorageService
- [ ] SI-03.4 — Criar a entidade Video e a migration
- [ ] SI-03.5 — Implementar o pré-cadastro do vídeo em rascunho
- [ ] SI-03.6 — Endpoint POST /videos/uploads
- [ ] SI-03.7 — Endpoints de URLs das partes e de status do upload
- [ ] SI-03.8 — Fila de processamento e conclusão do upload
- [ ] SI-03.9 — Extrair metadados e thumbnail com FFmpeg
- [ ] SI-03.10 — Implementar o worker de processamento
- [ ] SI-03.11 — Infra: serviço video-worker no Compose
- [ ] SI-03.12 — Endpoints públicos de leitura, streaming, download e thumbnail
- [ ] SI-03.13 — Verificar o fluxo ponta a ponta
- [ ] SI-03.14 — Provar o upload real de 10 GiB
- [ ] SI-03.15 — Atualizar documentação e contrato OpenAPI

**Entregáveis da fase:**

- [ ] Upload de até 10 GiB funcional, sem o arquivo passar pela API
- [ ] Processamento automático do vídeo após o upload
- [ ] Streaming funcionando (`206`) e download
- [ ] URLs únicas geradas
- [ ] Storage, fila e worker sobem pelo Docker Compose

**Full test suites:**

- [ ] Testes unitários e de integração passam (`docker compose exec nestjs-api npm test`)
- [ ] Testes E2E passam (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Compilação sem erros (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passa (`docker compose exec nestjs-api npm run lint`)
- [ ] Build passa (`docker compose exec nestjs-api npm run build`)
