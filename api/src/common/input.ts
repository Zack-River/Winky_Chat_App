import { Body, Param, ParseIntPipe, type PipeTransform, Query } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';
import { Problem } from './problem.js';

/** Reads a value through a schema, or names every wrong field. */
export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    fields[issue.path.join('.') || 'form'] ??= issue.code === 'custom' ? issue.message : issue.code;
  }
  throw new Problem('check_fields', 422, fields);
}

class Check implements PipeTransform {
  constructor(private readonly schema: z.ZodType) {}

  transform(value: unknown): unknown {
    return checked(this.schema, value);
  }
}

const method = (target: object, key: string | symbol | undefined) =>
  [target, key!, Object.getOwnPropertyDescriptor(target, key!)!] as const;

/** A schema and its type share a name, and the documentation would take the schema for a class. */
function forgetType(target: object, key: string | symbol | undefined, index: number): void {
  const types = Reflect.getMetadata('design:paramtypes', target, key!) as unknown[] | undefined;
  if (types) types[index] = Object;
}

/** Reads the request body through a schema, and documents it. */
export const Input =
  (schema: z.ZodType): ParameterDecorator =>
  (target, key, index) => {
    forgetType(target, key, index);
    Body(new Check(schema))(target, key, index);
    const shape = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', target: 'openapi-3.0' });
    ApiBody({ schema: shape as object })(...method(target, key));
  };

/** Reads the query string through a schema, and documents it. */
export const Filters =
  (schema: z.ZodObject): ParameterDecorator =>
  (target, key, index) => {
    forgetType(target, key, index);
    Query(new Check(schema))(target, key, index);
    for (const name of Object.keys(schema.shape)) {
      ApiQuery({ name, required: false })(...method(target, key));
    }
  };

export const Id = (name = 'id') => Param(name, ParseIntPipe);

/** Shared pieces of the schemas. */
export const text = (max: number) => z.string().trim().min(1).max(max);
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
export const id = z.number().int().positive();
export const version = z.number().int().min(0);
/** A calendar day, stored at midnight UTC. */
export const day = z.iso.date().transform((value) => new Date(value));
export const queryId = z.coerce.number().int().positive();
/** Pages by the last id seen, so the last page is as quick as the first. */
export const paging = { before: queryId.optional(), size: z.coerce.number().int().min(1).max(100).default(20) };
