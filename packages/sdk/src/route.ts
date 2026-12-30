import type { z } from "zod";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Schema = z.ZodType;

/**
 * A form body (`application/x-www-form-urlencoded`) whose field `field`
 * holds JSON validated by `schema`: what a browser sends by submitting a
 * form, as the admin does to open a preview in a new tab.
 */
export interface FormBodySpec<S extends Schema = Schema> {
  readonly kind: "form";
  readonly field: string;
  readonly schema: S;
}

/** A JSON body validated by a schema, the raw bytes (uploads), or a form holding JSON. */
export type BodySpec = Schema | "binary" | FormBodySpec;

/** A body's schema: the JSON's, or the form field's; `undefined` for raw bytes. */
export function bodySchema(body: BodySpec | undefined): Schema | undefined {
  if (body === undefined || body === "binary") return undefined;
  return isFormBody(body) ? body.schema : body;
}

export function isFormBody(body: BodySpec | undefined): body is FormBodySpec {
  return (
    typeof body === "object" &&
    body !== null &&
    "field" in body &&
    "kind" in body &&
    body.kind === "form"
  );
}

/** Declares a form body whose field holds JSON. */
export function form<S extends Schema>(field: string, schema: S): FormBodySpec<S> {
  return { kind: "form", field, schema };
}

/** What a route answers on success. */
export type ResponseSpec =
  | { readonly kind: "json"; readonly status: 200 | 201; readonly schema: Schema }
  | { readonly kind: "empty" }
  | { readonly kind: "file"; readonly description: string };

/**
 * One route of the HTTP API, as data: what it takes and what it answers.
 * The server implements it (who may call it and what it does); clients call
 * it; OpenAPI (phase 6) is generated from it. It knows nothing about how a
 * route is served (ADR 0021).
 */
export interface RouteContract<
  P extends Schema | undefined = Schema | undefined,
  Q extends Schema | undefined = Schema | undefined,
  B extends BodySpec | undefined = BodySpec | undefined,
  R extends ResponseSpec = ResponseSpec,
> {
  readonly method: HttpMethod;
  /** Hono syntax: `/api/collections/:collection/entries/:id`. */
  readonly path: string;
  readonly summary: string;
  /**
   * For the admin alone: it may change in any version, and the reference
   * says so. A client of the API should not rely on it.
   */
  readonly internal?: true;
  readonly params?: P;
  readonly query?: Q;
  readonly body?: B;
  readonly response: R;
}

/** Declares a route contract, keeping the exact types of its schemas. */
export function defineRoute<
  P extends Schema | undefined = undefined,
  Q extends Schema | undefined = undefined,
  B extends BodySpec | undefined = undefined,
  R extends ResponseSpec = ResponseSpec,
>(contract: RouteContract<P, Q, B, R>): RouteContract<P, Q, B, R> {
  return Object.freeze({ ...contract });
}

/** A JSON response with its status and schema. */
export function json<S extends Schema, const Status extends 200 | 201 = 200>(
  schema: S,
  status?: Status,
): { readonly kind: "json"; readonly status: Status; readonly schema: S } {
  return { kind: "json", status: (status ?? 200) as Status, schema };
}

export const EMPTY = { kind: "empty" } as const satisfies ResponseSpec;

/** The output of a parsed part of a request; `undefined` when the route has none. */
export type Parsed<S> =
  S extends FormBodySpec<infer F> ? z.output<F> : S extends Schema ? z.output<S> : undefined;

/** What a successful call returns. */
export type ResponseOf<R> = R extends { kind: "json"; schema: infer S extends Schema }
  ? z.output<S>
  : R extends { kind: "empty" }
    ? undefined
    : Response;
