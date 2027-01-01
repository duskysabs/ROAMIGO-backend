# Scalar API reference

The backend generates an OpenAPI 3 document from its mounted NestJS controllers
and serves an interactive Scalar reference.

- Interactive reference: `GET /docs`
- Raw OpenAPI document: `GET /openapi.json`
- Printable reference: [`ROAMIGO-API-Documentation.pdf`](./ROAMIGO-API-Documentation.pdf)

To regenerate the printable reference, start the backend and run
`pnpm docs:pdf`. Set `OPENAPI_SOURCE` when the OpenAPI document is hosted at
another URL, and set `CHROME_PATH` when Chrome or Chromium is not in a standard
installation location.

Documentation is enabled automatically outside production. Production requires
`API_DOCS_ENABLED=true`, making exposure an explicit presentation/deployment
choice. Set `PUBLIC_BACKEND_URL` to the public HTTPS backend URL so Scalar's
request client targets the deployed service. If it is omitted, the current host
is used.

Protected operations use the `bearer` security scheme. Select **Authentication**
in Scalar and paste the Supabase access token for the synthetic Customer, Staff,
Administrator or Driver account being demonstrated. Public catalog, routing,
health and authentication operations are marked public. The PayMongo webhook is
documented as signature-authenticated rather than bearer-authenticated.

Scalar is an operational API client. Presentation users must use synthetic
non-production records and should avoid write operations they do not intend to
perform. The reference never contains database credentials, provider secrets or
stored access tokens.
