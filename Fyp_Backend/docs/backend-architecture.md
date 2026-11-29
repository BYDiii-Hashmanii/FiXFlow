# FixFlow Backend Architecture Guide

FixFlow connects customers who need repairs with technicians who work for service companies. The backend is a FastAPI application. It validates HTTP requests, signs users in, applies booking and job rules, stores records in SQLite through SQLAlchemy, and calls YOLO and Ollama for repair analysis and chat. Customers, technicians, and company owners use different parts of the same backend.

## Contents

- [How a request moves through the backend](#how-a-request-moves-through-the-backend)
- [Where the APIs and endpoints are defined](#where-the-apis-and-endpoints-are-defined)
- [What is inside the API schemas](#what-is-inside-the-api-schemas)
- [Middleware authentication and authorization](#middleware-authentication-and-authorization)
- [What controllers do](#what-controllers-do)
- [How repositories and the database work](#how-repositories-and-the-database-work)
- [End-to-end workflow](#end-to-end-workflow)
- [AI and model files](#ai-and-model-files)
- [Tests and local files](#tests-and-local-files)
- [Suggested reading order](#suggested-reading-order)

## How a request moves through the backend

```text
Angular frontend
      |
      v
FastAPI app in app/main.py  <--  settings and startup
      |
      v
Application-wide CORS middleware
      |
      v
Matching route in app/routes/
      |-- Inputs from JSON, URL, query string or multipart form
      |-- Schema validation and dependencies for auth, roles and database access
      |
      v
Controller, route-local logic or repository helper
      |-- SQLAlchemy session, ORM models and SQLite
      |-- Validated photos on disk
      |-- Background analysis or chat inference where applicable
      |
      v
JSON response or protected image response
```

The Angular development frontend uses `http://127.0.0.1:8000/api`. Its HTTP client builds API URLs from the environment, and its authentication interceptor adds a bearer token to eligible API requests. [Frontend environment](../../Fyp_frontend/src/environments/environment.development.ts) · [API client](../../Fyp_frontend/src/app/core/api/api-client.service.ts) · [Authentication interceptor](../../Fyp_frontend/src/app/core/interceptors/auth.interceptor.ts)

| File | What it controls |
| --- | --- |
| [`app/main.py`](../app/main.py) | Creates the application, adds CORS, registers error handlers, includes routers, and defines `/health` and `/api/health`. Its lifespan validates the signing key, runs database migrations, optionally seeds demo data, and checks the vision model. |
| [`app/config/settings.py`](../app/config/settings.py) | Loads application configuration from environment variables and the backend `.env`. Defaults include `/api`, `fixflow.db`, `uploads/`, local Angular origins, token expiry, model paths and model timeouts. The development key can be generated in memory when explicitly enabled. |
| [`app/database/session.py`](../app/database/session.py) | Creates the SQLAlchemy engine, declarative `Base` and `SessionLocal` factory. `get_db()` yields a session for a request and closes it afterward. SQLite connections enable foreign-key checks. Code that writes data calls `commit()` explicitly. |

From `Fyp_Backend`, `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000` starts the configured backend. With it running, `/docs` opens Swagger UI, `/redoc` opens ReDoc, and `/openapi.json` exposes the machine-readable API description. `/api/health` returns app status, name, and version. Setup and environment variables are documented in the [backend README](../README.md) and [.env.example](../.env.example).

Most successful JSON responses use `ApiResponse.wrap()` and contain `success`, `data`, `message`, and a UTC `timestamp`. The error handlers in `main.py` return `success: false`, `data: null`, a message, a `correlationId`, and `errors`. For request validation failures, `errors` contains field locations and messages. Health returns a small plain JSON object, and media returns an image using `FileResponse`.

## Where the APIs and endpoints are defined

Each file in `app/routes/` creates an `APIRouter`. A decorator such as `@router.post("/requests")` binds an HTTP method and a path to the function below it. Handler arguments show the inputs and dependencies. `response_model=...` describes the response FastAPI validates and documents. A router-level `prefix` is added first, followed by the app-level prefix when the router is included. For example, the owner router has `prefix="/owner"` and defines `@router.get("/dashboard")`. With the default setting, the application exposes both `GET /api/owner/dashboard` and `GET /owner/dashboard`.

The inventory below uses the bare paths from the application. Add `/api` to any router path for the default prefixed URL. Health paths are explicitly declared in `main.py`. The media path defaults to `/uploads/{filename}` and follows `STATIC_URL` if configured differently. **Scoped** means a signed-in caller also needs access to the specific record. Braces mark a path parameter supplied by the client.

### Authentication and public directory

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /health`, `GET /api/health` | Public | Return status, app name, and version. |
| `POST /auth/register` | Public | Create a customer account and return sign-in data. |
| `POST /auth/login` | Public | Check phone or email and password, then issue a JWT. |
| `GET /auth/me`, `GET /users/me` | Signed in | Return the current user's profile. |
| `PUT /users/me` | Customer | Update the customer's own profile. |
| `GET /categories` | Public | List service categories with icon names. |
| `GET /technicians` | Public | List active technicians with optional category, availability and ranking filters. |
| `GET /technicians/{id}` | Public | Get an active technician by user ID. |

Definitions in [main.py](../app/main.py), [auth_routes.py](../app/routes/auth_routes.py), [category_routes.py](../app/routes/category_routes.py), and [technician_routes.py](../app/routes/technician_routes.py).

### Service requests and technician offers

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /requests` | Customer | Create a request from multipart form fields and an optional photo, then schedule analysis. |
| `GET /requests` | Scoped | List requests with `tab`, `status`, `limit`, and `offset` filters. `tab=history` includes completed, paid, self-solved and cancelled requests, plus issued invoice summaries for the customer. |
| `GET /requests/{id}` | Scoped | Read request details and analysis data. Customers also receive the issued invoice summary when available. |
| `PATCH /requests/{id}/category` | Scoped customer | Choose the service category before assignment. Resume guidance if waiting for a category decision. |
| `GET /requests/{id}/analysis`, `POST /requests/{id}/analyze` | Scoped | Return current analysis and progress. Both paths call the same handler and read saved state. |
| `POST /requests/{id}/solved` | Scoped customer | Mark an eligible request as self-solved. |
| `POST /requests/{id}/cancel` | Scoped customer | Cancel an eligible request. |
| `POST /requests/{id}/auto-select` | Scoped customer | Find the highest-ranked eligible technician. Sending the offer is a separate call. |
| `POST /requests/{id}/offers` | Scoped customer | Send an offer to the selected technician. |
| `GET /requests/{id}/track` | Scoped | View available offer, job, invoice, and timeline information. |
| `GET /requests/{id}/invoice` | Scoped | Get the invoice associated with the request's job. |
| `GET /technician/offers` | Technician | List that technician's pending offers. |
| `GET /technician/requests/{id}` | Technician with an offer | Read that technician's offer card and related request details. |
| `POST /offers/{id}/accept` | Offer recipient | Accept a pending offer and create its job. |
| `POST /offers/{id}/decline` | Offer recipient | Decline a pending offer with a reason. |

Definitions in [request_routes.py](../app/routes/request_routes.py) and [offer_routes.py](../app/routes/offer_routes.py).

### Jobs invoices and reviews

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /jobs` | Scoped | List visible jobs with optional status and pagination. |
| `GET /jobs/{id}` | Scoped | Read work details, timeline, parts, and photos. |
| `POST /jobs/{id}/start` | Assigned technician | Move an accepted job into progress. |
| `PUT /jobs/{id}/update`, `POST /jobs/{id}/update` | Assigned technician | Update work notes, parts, labour hours, and expected completion. |
| `POST /jobs/{id}/complete` | Assigned technician | Mark an in-progress job completed. |
| `POST /jobs/{id}/invoice` | Assigned technician | Issue an invoice for completed work. |
| `POST /jobs/{id}/review` | Job's customer | Leave one review after paid closure. |
| `POST /jobs/{id}/photos` | Assigned technician | Attach a `before`, `after`, or `progress` image to in-progress work. |
| `GET /invoices/{id}` | Scoped | Get invoice status, costs, and work details. |
| `POST /invoices/{id}/pay` | Invoice's customer | Record a simulated payment and close the job and request. |
| `GET /invoices/{id}/receipt` | Invoice's customer | Get receipt details for an invoice with a recorded payment. |

Definitions in [job_routes.py](../app/routes/job_routes.py) and [invoice_routes.py](../app/routes/invoice_routes.py).

### Technician profile

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /technician/profile` | Technician | Read account and technician profile details. |
| `PUT /technician/profile` | Technician | Update account details. |
| `PUT /technician/availability` | Technician | Set `available`, `busy`, or `unavailable`. |
| `GET /technician/schedule` | Technician | List schedule entries derived from assigned jobs. |
| `GET /technician/ratings` | Technician | List received reviews. |

Definitions in [technician_profile_routes.py](../app/routes/technician_profile_routes.py).

### Company owner portal

All endpoints in this table require the owner role. Company-related data is filtered to the owner's company.

| Method and path | Purpose |
| --- | --- |
| `GET /owner/dashboard` | Return owner greeting, counts, and recent company jobs. |
| `GET /owner/technicians` | List company technicians. |
| `GET /owner/technicians/{id}` | Read one company technician. |
| `POST /owner/technicians` | Create a technician user and company profile. |
| `PUT /owner/technicians/{id}` | Update company technician details. |
| `GET /owner/jobs` | List company jobs, optionally grouped by `active` or `completed`. |
| `GET /owner/jobs/{id}` | Read a company job with its timeline and costs. |
| `GET /owner/invoices` | List company invoices with optional status filtering. |
| `GET /owner/invoices/{id}` | Read a company invoice. |
| `GET /owner/feedback` | Return company review statistics and paginated reviews. |
| `GET /owner/feedback/{id}` | Read one company review. |
| `GET /owner/notifications` | List notifications addressed to the signed-in owner. |
| `GET /owner/profile` | Read the owner profile with company name. |
| `PUT /owner/profile` | Update the signed-in owner's account details. |

Definitions in [owner_routes.py](../app/routes/owner_routes.py).

### Notifications chat and media

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /notifications` | Signed in | List the caller's notifications and role-specific UI links. |
| `POST /notifications/{id}/read` | Recipient | Mark one notification read. |
| `POST /notifications/read-all` | Signed in | Mark the caller's unread notifications read. |
| `POST /ai/chat`, `POST /chat` | Signed in | Generate a repair assistant reply from supplied conversation and optional context. |
| `GET /uploads/{filename}` | Scoped | Return a photo referenced by a visible request or job. |

Definitions in [notification_routes.py](../app/routes/notification_routes.py), [chat_routes.py](../app/routes/chat_routes.py), and [media_routes.py](../app/routes/media_routes.py).

Request detail lookups accept a public request number such as `FF-0142` or a numeric request ID. Job lookups accept the linked public request number or a numeric **job** ID. Invoice lookups accept a public invoice number such as `INV-2026-0001` or a numeric invoice ID. Technician IDs in URLs refer to technician user IDs. [Scoped record lookups](../app/database/repositories/access.py)

## What is inside the API schemas

A Pydantic schema describes data crossing the HTTP boundary. For example, `CreateOffer` says the client must send `technicianId` as a positive bounded integer. The matching route gives that validated value to `OfferController`, which checks whether the technician can receive the offer. `RequestOffer` in `database/models.py` describes how the resulting offer is stored in SQLite. The three definitions answer different questions about the same operation.

| File in `app/api/schemas/` | Contents and use |
| --- | --- |
| [auth_schemas.py](../app/api/schemas/auth_schemas.py) | `LoginRequest`, `RegisterRequest`, `UserResponse`, and reusable validators for names, addresses, phones, email, and passwords. Login takes `phoneOrEmail` and `password`. Email and phone normalization also support profile and technician inputs. The active user response is assembled by `format_user_response()`. |
| [common_schemas.py](../app/api/schemas/common_schemas.py) | Generic `ApiResponse[T]` wrapper. Most routes use `ApiResponse[dict]` or `ApiResponse[list]`. Some owner routes declare nested response types explicitly. |
| [workflow_schemas.py](../app/api/schemas/workflow_schemas.py) | Active JSON inputs for category selection, offers, decline reasons, job work and parts, reviews, payment, profile changes, and technician create/update/availability. Shared `RequestBody` rejects extra fields. Types bound quantities, money, IDs, strings and review ratings. |
| [owner_contracts.py](../app/api/schemas/owner_contracts.py) | Active typed owner outputs such as `OwnerTechnician`, `CompanyJob`, `CompanyInvoice`, `CompanyReview`, and `FeedbackSummary`, plus related timeline and line-item shapes. |
| [notification_schemas.py](../app/api/schemas/notification_schemas.py) | Contains `AppNotificationSchema`, `ChatMessage`, `ChatRequest`, and `ChatResponse`. Chat uses `ChatRequest` to validate history and context. Message roles are `user` or `assistant`. The live chat response and notification lists are assembled in their handlers. |
| [pagination.py](../app/api/schemas/pagination.py) | A FastAPI dependency for `limit` and `offset`. The defaults are 50 and 0, and `limit` can be 1 through 100. `apply(query)` adds the limits to a SQLAlchemy query. |
| [request_schemas.py](../app/api/schemas/request_schemas.py) | Earlier shape definitions for request creation/response, AI steps, technician summaries, and offers. The current create route declares `Form` and `File` inputs directly, and its controller builds the response. |
| [job_schemas.py](../app/api/schemas/job_schemas.py) | Earlier shapes for parts, photos, timeline, job information, work update, and decline input. Job writes currently use `WorkUpdate`, and decline uses `DeclineOffer` from `workflow_schemas.py`. |
| [invoice_schemas.py](../app/api/schemas/invoice_schemas.py) | Earlier invoice and payment shapes. The active payment endpoint uses the stricter `PayInvoice` input. |
| [review_schemas.py](../app/api/schemas/review_schemas.py) | Earlier review shapes. The active review endpoint uses `SubmitReview`, which validates ratings from 1 through 5. |
| [owner_schemas.py](../app/api/schemas/owner_schemas.py) | Earlier dashboard and technician payload classes. Current technician writes use `workflow_schemas.py`, and typed owner outputs use `owner_contracts.py`. |

FastAPI also validates parameters directly where routes declare `Path`, `Query`, `Form`, or `File`. For example, `POST /requests` takes form fields `categoryId`, `description`, and `accessTime`, plus the optional `photo`. The controller requires a description or photo. `POST /jobs/{id}/photos` takes multipart `photo` and `photoType`. Most other writes use JSON. For the exact contract of an endpoint, open its handler and follow the schema in its function signature. [Request inputs](../app/routes/request_routes.py) · [Job photo inputs](../app/routes/job_routes.py)

## Middleware authentication and authorization

Middleware runs around requests at the application level. A dependency runs for a particular route or router because it was declared using `Depends`. This backend uses both mechanisms.

| Component | Function | Where it runs |
| --- | --- | --- |
| `CORSMiddleware` | Allows configured browser origins, HTTP methods, and headers, including `Authorization` and `Content-Type`. It handles browser CORS preflight. | Installed globally with `app.add_middleware(...)` in [main.py](../app/main.py). Origins come from [settings.py](../app/config/settings.py). |
| `get_current_user()` | Reads `Authorization: Bearer <token>`, decodes the JWT, loads its user, verifies the account is active and checks that the claim matches the user's current role. A missing or unusable session returns `401`. | Declared with `Depends(get_current_user)` for signed-in endpoints, such as `/auth/me`, request and job reads, notifications, chat, and media. Defined in [auth_middleware.py](../app/middlewares/auth_middleware.py). |
| `require_role(role)` | Builds a dependency that first authenticates the user, then checks for a required role. A signed-in caller with the wrong role gets `403`. | Used through `customer_only`, `tech_only`, and `owner_only` in route modules. The owner router applies it at the router level as well. Defined in [auth_middleware.py](../app/middlewares/auth_middleware.py). |
| Password and JWT helpers | Hash and check passwords with bcrypt, sign access tokens using HS256, and verify tokens with required `sub`, `role`, and `exp` claims. | Called by authentication, profile provisioning, seeding, and tests as applicable. These are ordinary functions in [security.py](../app/middlewares/security.py). |
| `limit_attempts()` | Counts attempts in process memory per operation, client address, and identifier. The current limit is ten attempts per 60-second window for each key. | Called explicitly in login, registration, and chat handlers. A rate-limited request gets `429`. Defined in [auth_routes.py](../app/routes/auth_routes.py). |
| Resource access helpers | Filter records to what the authenticated user can see. Customers see their records, technicians see requests offered to them and jobs assigned to them, and owners see company-related records. Invoices inherit job access. | Used by request, job, invoice, owner, and media routes. Missing or out-of-scope records generally return `404`. Defined in [access.py](../app/database/repositories/access.py). |

`app/middlewares/` contains the authentication dependencies and security helpers. The application's CORS registration and exception handlers live in `main.py`. For example, uploading a job photo checks the user's token, requires the technician role, fetches the job through `job_record()` within that technician's scope, and requires the job to be in progress. [Job photo handler](../app/routes/job_routes.py)

## What controllers do

A controller coordinates the business operation requested by a route. It can check whether a change is allowed, read and write related database rows, commit a group of changes, and format the result for the frontend. For example, accepting an offer updates the request and offer, creates a job, and adds a notification within one transaction. Controllers are ordinary Python classes and functions called by the route handlers.

| File in `app/controllers/` | Main responsibilities |
| --- | --- |
| [auth_controller.py](../app/controllers/auth_controller.py) | Looks up users by phone or email, checks password and account status, registers customers, issues login tokens, and formats user data through `format_user_response()`. `signed_in()` builds the token and user result. |
| [request_controller.py](../app/controllers/request_controller.py) | Creates requests and stores optional photos. Lists and tracks requests, formats their UI payloads, chooses a candidate technician, and applies category choices. Also defines the background analysis and guidance tasks. |
| [analysis_decision.py](../app/controllers/analysis_decision.py) | Uses a `Detection` and a customer category to calculate an `AnalysisDecision`. Applies confidence and label policy, resolves or flags category differences, combines urgency, and determines whether DIY steps are allowed. This logic can be tested directly with Python inputs. |
| [offer_controller.py](../app/controllers/offer_controller.py) | Builds offer cards and the technician inbox. Verifies the technician is active, available, and in the right category. Records an offer, accepts or declines it, creates a job on acceptance, and adds notifications. |
| [job_controller.py](../app/controllers/job_controller.py) | Advances accepted jobs to in-progress and completed states. Updates parts, labour and notes while work is in progress, issues invoices, and formats job and photo output. It calculates labour from hours and the technician's stored rate, and calculates the invoice from persisted part and labour amounts. |
| [invoice_controller.py](../app/controllers/invoice_controller.py) | Formats invoice and receipt data, records simulated payment, and closes the linked job and request. Repeating payment after it was recorded returns the existing receipt. |
| [owner_controller.py](../app/controllers/owner_controller.py) | Builds dashboard statistics, manages company technicians, lists company jobs and invoices, computes feedback aggregates, and maps ORM objects into owner-facing payloads. |
| [profile_controller.py](../app/controllers/profile_controller.py) | Provides `update_profile()` for shared account edits and `TechnicianProfileController` for the technician profile, availability, schedule, and received ratings. |
| [technician_controller.py](../app/controllers/technician_controller.py) | Wraps the directory repository and formats technician records. The live technician self-service availability endpoint uses `TechnicianProfileController`. |
| [chat_controller.py](../app/controllers/chat_controller.py) | Passes conversation history and optional context to the Ollama-backed chat implementation. The route handles authentication, rate limiting, the timeout and a fallback message. |
| [lifecycle.py](../app/controllers/lifecycle.py) | Provides conditional status updates, state-conflict and commit helpers, notification creation, and the shared early cancellation/self-solve operation. |
| [uploads.py](../app/controllers/uploads.py) | Checks file size, image format and dimensions with Pillow. Accepted input up to 5 MiB and 4096 pixels on the longest edge is converted to RGB JPEG and stored with a generated name. Used by request creation and job photo upload. `media_url()` builds the returned image path. |

Some handlers perform their own database work. For example, the category route queries categories and attaches icon names. The notifications routes call `NotificationRepository` directly, and `job_routes.py` contains the review and photo upload operations. The media route checks the database for a visible reference before serving a stored image. For any feature, start with its route and follow the calls it actually makes. [Category routes](../app/routes/category_routes.py) · [Notification routes](../app/routes/notification_routes.py) · [Job routes](../app/routes/job_routes.py) · [Media routes](../app/routes/media_routes.py)

## How repositories and the database work

A repository groups recurring database queries and writes. For example, `TechnicianRepository.list_all()` takes the directory filters and builds the SQLAlchemy query for them. SQLAlchemy ORM models represent database tables and relationships. The application uses repositories for some operations and performs queries or writes directly through the SQLAlchemy session for others. Several workflow operations keep all related writes under one controller-managed commit.

### Repository and query helper files

| File in `app/database/repositories/` | Responsibility and use |
| --- | --- |
| [user_repository.py](../app/database/repositories/user_repository.py) | Provides reusable helpers for user lookup, creation, and updates. The live login and registration flows query users directly in `AuthController`. |
| [technician_repository.py](../app/database/repositories/technician_repository.py) | Finds active technicians and filters directory results. `by_best_match()` ranks by descending average rating, descending review count, ascending service rate, then ascending user ID. Both directory best-match mode and request auto-selection use it. |
| [notification_repository.py](../app/database/repositories/notification_repository.py) | Lists and marks notifications for the specified recipient. The lifecycle helper adds notification rows as part of workflow transactions. |
| [request_repository.py](../app/database/repositories/request_repository.py) | Contains request lookups, listings and CRUD helpers. Current request handlers use scoped helpers and controller queries. |
| [job_repository.py](../app/database/repositories/job_repository.py) | Contains job lookups, company and technician lists, and CRUD helpers. Current job handlers use scoped helpers and controller queries. |
| [invoice_repository.py](../app/database/repositories/invoice_repository.py) | Contains invoice lookup, company listing, write and numbering helpers. Current invoice flows use scoped lookups, controller logic and shared numbering. |
| [access.py](../app/database/repositories/access.py) | Centralizes database visibility rules and lookups for companies, technicians, requests, jobs and invoices. `request_record()`, `job_record()`, and `invoice_record()` combine visibility and ID matching. |
| [loading.py](../app/database/repositories/loading.py) | Defines eager-loading options for technician, request, job and review relationships so common lists can fetch related rows in batches. |
| [numbers.py](../app/database/repositories/numbers.py) | Allocates request numbers like `FF-0142` and year-based invoice numbers like `INV-2026-0001`. Uses the `NumberSequence` table to increment counters and starts a new counter after any existing matching numbers. |

### Models and relationships

[`app/database/models.py`](../app/database/models.py) is the ORM map of the live database. It declares table names, columns, types, foreign keys, constraints, and relationships. Enums define values for roles, availability, urgency, booking mode, request/offer/job/invoice status, photo type and notifications. A few important relationships are visible in this sketch.

```text
User (owner) -> Company -> Technicians -> each Technician has a User account
ServiceCategory -> Technicians and ServiceRequests
User (customer) -> ServiceRequests
ServiceRequest -> Offers -> Technician
ServiceRequest -> optional AI Analysis -> ordered Repair Steps
ServiceRequest -> optional Job -> Job Parts and Job Photos
Job -> optional Invoice -> optional Payment
Job -> optional Review
User -> Notifications, which can reference a ServiceRequest
```

| Models | Stored data |
| --- | --- |
| `User`, `Company`, `Technician`, `ServiceCategory` | Accounts and roles, companies and their owners, technician service profiles, and supported repair categories. `Technician.user_id` also identifies its user account. |
| `ServiceRequest` | Customer, request number, selected/detected/suggested/final category data, description, photo path, assigned technician, analysis progress, urgency and workflow status. `effective_category` uses the final category when available and falls back to the original selection. |
| `AiAnalysis`, `AiRepairStep` | Persisted problem title, summary, urgency, safety note and ordered steps for a request. |
| `RequestOffer` | Technician, quoted price, status, response time and decline reason. A request and technician pair is unique. |
| `Job`, `JobPart`, `JobPhoto` | One job per request, work state and timestamps, quantities and costs, and file paths for attached photos. |
| `Invoice`, `Payment`, `Review` | One invoice and one review per job, and one payment per invoice. Records store amounts and states, the chosen payment method, and customer feedback. |
| `Notification`, `NumberSequence` | Recipient-specific notification data and read state, plus counters for public identifiers. |

### Database startup and maintenance

| File | Role |
| --- | --- |
| [session.py](../app/database/session.py) | Opens connections and provides the session used by route handlers. Background analysis opens separate sessions against the same database engine. |
| [migrations.py](../app/database/migrations.py) | Creates tables for a new database and upgrades existing SQLite tables. `migrate()` records applied versions in `schema_migrations`, runs under a write transaction, and checks foreign keys before committing. It runs at app startup and can also be run as `python -m app.database.migrations`. |
| [seed.py](../app/database/seed.py) | Populates a development database with service categories, sample users, companies, technicians, and workflow data. Startup calls it when `SEED_DEMO` is enabled. The seeder skips a database that already has categories. |
| [reconcile.py](../app/database/reconcile.py) | Maintenance CLI for historical data. Reports jobs missing an accepted offer and paid invoices with inconsistent amounts, payer, or closure states. The default is read-only. `--apply` only repairs eligible closure states when the payer and amount match. |
| [docs/design.sql](design.sql) | Historical PostgreSQL design. For the running SQLite backend, read the ORM definitions and versioned migrations. |

The five migrations in `migrations.py` cover the following changes in order.

1. Rebuild selected older tables to incorporate `CHECK` constraints using the ORM table definitions.
2. Add request analysis state and detector metadata, and mark old analysis data as legacy where applicable.
3. Add indexes used by list queries.
4. Add analysis progress fields such as `analysis_stage` and `vision_state`.
5. Add category decision fields, display name, and DIY/safety decision data to requests.

## End-to-end workflow

### Sign in

1. The frontend posts `phoneOrEmail` and `password` to `/api/auth/login`. The `LoginRequest` schema normalizes the identifier and validates the input.
2. `auth_routes.py` checks its attempt counter and calls `AuthController.login()`. The controller looks up the account, checks its password hash and active status, and returns the token and user data.
3. The frontend can send that token in the `Authorization` header to `/api/auth/me` or another protected route. FastAPI runs `get_current_user()` to associate the request with the active account. Routes that read a specific repair record then check its scope. [Auth route](../app/routes/auth_routes.py) · [Auth controller](../app/controllers/auth_controller.py) · [Auth dependency](../app/middlewares/auth_middleware.py)

### Create a request and analyze it

1. The customer posts a category plus a description, photo, or both to `/api/requests`. `RequestController.create_request()` validates the category, stores the photo if provided, allocates the public request number, and commits the request with `status=ai_analysis` and `analysis_state=pending`.
2. The route schedules `analyze_request()` using FastAPI `BackgroundTasks`. This work runs in the application process after the response is sent and uses its own database sessions. The customer can read `/api/requests/{id}/analysis` to get status, progress, and any result.
3. For a photo, YOLO returns detections and the highest-confidence class. `analysis_decision.py` applies the label map and configured confidence threshold. A confident detection can confirm the chosen category, resolve an original `Other` selection, or produce a mismatch that waits for the customer's choice. Without a confident detection, the original category is retained, and unresolved `Other` requires a booking category choice.
4. When enough information exists and a category mismatch has been resolved, `complete_guidance()` calls Ollama and stores the structured analysis and allowed DIY steps. Policy can suppress steps or raise urgency. The response includes separate vision and overall analysis fields, plus `categoryChoiceRequired` when applicable. An unavailable model can produce a failed analysis, and eligible requests can still proceed after analysis finishes and category requirements are met. [Request routes](../app/routes/request_routes.py) · [Request controller](../app/controllers/request_controller.py) · [Category and urgency rules](../app/controllers/analysis_decision.py)

### Book a technician and pay after the work

| Action | Request state | Related state and data |
| --- | --- | --- |
| Request created and analyzed | `ai_analysis` | Analysis progress is stored separately from the request workflow state. |
| Customer sends an offer | `waiting` | A `pending` offer records the technician and quoted rate. The technician receives a notification. |
| Technician declines | `ai_analysis` | The offer becomes `declined`, the assignment is cleared, and the customer can choose another technician. Tracking can display `declined` as a derived status. |
| Technician accepts | `accepted` | The offer becomes `accepted` and the backend creates one `accepted` job. |
| Technician starts work | `in_progress` | The job becomes `in_progress`. The technician can update parts and labour, add notes, and upload work photos. |
| Technician completes work | `completed` | The job becomes `completed`. The technician can issue an invoice. |
| Technician issues invoice | `completed` | The issued invoice becomes `unpaid`. An existing draft can be issued. |
| Customer pays | `closed_paid` | The backend records a simulated payment, sets invoice to `paid`, closes the job and returns receipt details. Payment methods are `cash`, `card`, `jazzcash`, `easypaisa`, and `bank_transfer`. These values are recorded locally. |
| Customer reviews | `closed_paid` | The customer can submit one review for the paid, closed job. |

`/auto-select` ranks available technicians for the effective category and skips technicians already offered that request. Both an automatically suggested choice and a manually chosen technician go through `/requests/{id}/offers` to start booking. Before work starts, eligible requests can also become `cancelled` or `solved_by_customer`. Shared conditional updates reject actions involving stale or incompatible states with `409`. [Offer controller](../app/controllers/offer_controller.py) · [Job controller](../app/controllers/job_controller.py) · [Invoice controller](../app/controllers/invoice_controller.py) · [Lifecycle helpers](../app/controllers/lifecycle.py)

## AI and model files

| Path under `app/model_handle/` | Purpose |
| --- | --- |
| [image_model/model_loader.py](../app/model_handle/image_model/model_loader.py) | Loads the configured Ultralytics YOLO weights, validates the detector labels, and caches the inference instance. Startup with `PRELOAD_IMAGE_MODEL=false` still attempts to load and validate the weights, but skips caching the result. An unavailable model is logged, while a label mapping error stops startup. |
| [image_model/prediction.py](../app/model_handle/image_model/prediction.py) | Converts input to RGB, runs detection, and returns a list of classes, confidences and boxes, plus the highest-confidence detection. |
| [image_model/label_map.py](../app/model_handle/image_model/label_map.py) | Maps detector labels to readable problem names, seeded category IDs, urgency, safety policy and guidance hints. Custom category data needs to preserve those mapped IDs for the decisions to line up with the service categories. |
| [llama_model/repair_guidance.py](../app/model_handle/llama_model/repair_guidance.py) | Calls Ollama for structured repair guidance and validates the generated JSON through `RepairGuidance`. It provides the background analysis used by service requests. |
| [llama_model/chatbot.py](../app/model_handle/llama_model/chatbot.py) | Builds the repair assistant prompt and calls Ollama for a conversational answer. Chat history comes from the request payload. |
| [llama_model/model_loader.py](../app/model_handle/llama_model/model_loader.py) | Supplies the configured Ollama model name and contains a separate availability helper. Ollama itself runs as a separate service. |
| [inference.py](../app/model_handle/inference.py) | Runs model calls in bounded thread pools. Image inference has one worker. Chat and guidance share a two-worker pool. The caller's wait is timed, and a running worker retains its slot until it finishes. |
| [ModelHandle](../app/model_handle/ModelHandle) | An Ollama Modelfile for a local GGUF model. Its `FROM` line contains a machine-specific path. |
| [models.py](../app/model_handle/models.py) | Standalone terminal chat demo using Ollama. This file is separate from the SQLAlchemy models in `database/models.py`. |
| [cv_model.py](../app/model_handle/cv_model.py) | Standalone Streamlit vision demo with its own model path and user interface. The FastAPI detector uses the `image_model` modules. |

The [YOLO training directory](../app/model_handle/fixFlow_Model_cv/FixFlow_Training_Final_model/FixFlow_YOLO11s_v2/) contains `args.yaml` for training options, `results.csv` and `results.png` for training metrics, confusion matrices and `Box*` evaluation curves, `labels.jpg`, and sample training/validation images. The inference loader reads `YOLO_MODEL_PATH`, which defaults to `weights/best.pt` under that run directory. Git ignores `.pt` and `.gguf` model weight files, so the tracked plots and metrics can be present independently of the weights. [Settings](../app/config/settings.py) · [Git ignore rules](../../.gitignore)

## Tests and local files

### Automated tests

[`pytest.ini`](../pytest.ini) sets `testpaths = tests`, so a normal `python -m pytest -q` from `Fyp_Backend` discovers the maintained suite under `tests/`. `conftest.py` creates an isolated SQLite database and upload directory under pytest's `tmp_path`, overrides the application's database dependency, and provides test accounts and tokens. The shared `prefix` fixture exercises endpoints with both `""` and `"/api"` where used. The fixtures provide controlled guidance results, and specific tests can substitute image detection or exercise installed models when available.

| File | Coverage |
| --- | --- |
| [tests/conftest.py](../tests/conftest.py) | Shared fixtures for the FastAPI test client, database, uploads, roles, JWT headers and model doubles. |
| [tests/test_identity.py](../tests/test_identity.py) | Login and identity normalization, invalid sessions, role and record checks, and protection of uploaded photos. |
| [tests/test_contracts.py](../tests/test_contracts.py) | Owner response shapes, job photos, profiles, and recipient-scoped notifications. |
| [tests/test_analysis.py](../tests/test_analysis.py) | Analysis states, text-only input, unavailable guidance, and the relationship between AI results and booking. |
| [tests/test_label_decisions.py](../tests/test_label_decisions.py) | Category decisions, urgency and DIY policy, label mapping, migration of legacy categories, and optional checks with real models. |
| [tests/test_lifecycle.py](../tests/test_lifecycle.py) | Offer and job transitions, early termination, competing acceptance, database constraints, and the invoice issuance requirement. |
| [tests/test_full_workflow.py](../tests/test_full_workflow.py) | The cross-role workflow and pagination. |
| [tests/test_technician_ranking.py](../tests/test_technician_ranking.py) | Agreement between auto-selection and directory ranking. |
| [test_backend.py](../test_backend.py) and [verify_e2e.py](../verify_e2e.py) | Older standalone API checks outside default test discovery. They use the normal app configuration, so use the maintained suite for isolated testing. |

### Files and folders you may see in the IDE

| Entry | What it is and why it exists |
| --- | --- |
| `.pytest_cache/` | Pytest's cache across runs. Common entries include collected test IDs and last-failure information. Pytest recreates it when needed. |
| `.pytest-tmp-*` | Temporary test working directories. The project has several named runs, including `.pytest-tmp-label-decisions`, `.pytest-tmp-migration`, and `.pytest-tmp-verified`. They can contain per-test subdirectories with isolated databases and test uploads. |
| `__pycache__/` and `*.pyc` | Python's compiled bytecode cache, created as modules are imported. |
| `.venv/`, `.venv-check/`, `.venv312/`, `.venv-python310-backup/` | Local virtual environments or copies of them, with Python launchers and installed packages. The backend README specifies Python 3.12 for setup. |
| `.python/` and `.uv-cache/` | Local Python runtime files and cached package/build data for the `uv` toolchain. These support development tooling. |
| `.env` and [`.env.example`](../.env.example) | The local `.env` contains runtime settings and may contain secrets. `.env.example` is the tracked configuration template. |
| `fixflow.db`, `fixflow.db.bak`, `fixflow.db.bak.*` | The default local SQLite database and backup copies. `DATABASE_PATH` can point to a different database. These can contain application data and should be treated differently from generated test caches. |
| `uploads/` | Stores runtime request and job photos. SQLite stores their paths, and `media_routes.py` serves them to authorized callers. |
| [requirements.txt](../requirements.txt) | Pinned Python dependencies for HTTP handling, validation, SQLite ORM access, authentication, model integration, image processing and testing. |
| [README.md](../README.md) | Backend setup, deployment settings, migration and verification instructions. |
| [Repository `.gitignore`](../../.gitignore) | Keeps local environment files, virtual environments, test caches, databases, backups, uploads, and AI weights out of Git. |

## Suggested reading order

1. Open [main.py](../app/main.py) to see the application startup, middleware and router registration.
2. Follow [auth_routes.py](../app/routes/auth_routes.py), [auth_schemas.py](../app/api/schemas/auth_schemas.py), and [auth_controller.py](../app/controllers/auth_controller.py) to understand a simple request with a JSON body and response.
3. Follow the create handler in [request_routes.py](../app/routes/request_routes.py) into [request_controller.py](../app/controllers/request_controller.py) to see how a multipart request becomes a database record and starts background analysis.
4. Read [models.py](../app/database/models.py) alongside [migrations.py](../app/database/migrations.py). Then read [access.py](../app/database/repositories/access.py) to see how relationships determine what each role can view.
5. Open [test_full_workflow.py](../tests/test_full_workflow.py) for an executable example that connects the customer, technician, and owner journeys.
