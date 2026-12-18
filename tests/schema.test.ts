import { describe, it, expect } from "vitest";
import { generateSchema, generateSchemaString } from "../src/schema.js";
import { parseEnv } from "../src/parser.js";

function schemaFrom(content: string, opts?: Parameters<typeof generateSchema>[1]) {
  return generateSchema(content, opts) as Record<string, unknown>;
}

function props(content: string, opts?: Parameters<typeof generateSchema>[1]): Record<string, any> {
  return schemaFrom(content, opts).properties as Record<string, any>;
}

describe("schema", () => {
  describe("generateSchema", () => {
    it("produces a draft-07 JSON Schema object", () => {
      const schema = schemaFrom("PORT=3000");
      expect(schema.$schema).toBe("http://json-schema.org/draft-07/schema#");
      expect(schema.type).toBe("object");
      expect(schema.title).toBe("Environment Variables");
      expect(schema.properties).toBeDefined();
    });

    it("infers integer type", () => {
      const p = props("PORT=3000");
      expect(p.PORT.type).toBe("integer");
    });

    it("infers number/float type", () => {
      const p = props("RATE=3.14");
      expect(p.RATE.type).toBe("number");
    });

    it("infers boolean type", () => {
      const p = props("DEBUG=true\nVERBOSE=false");
      expect(p.DEBUG.type).toBe("boolean");
      expect(p.VERBOSE.type).toBe("boolean");
    });

    it("infers URI format for URLs", () => {
      const p = props("DATABASE_URL=postgres://localhost:5432/db");
      expect(p.DATABASE_URL.type).toBe("string");
      expect(p.DATABASE_URL.format).toBe("uri");
    });

    it("infers email format", () => {
      const p = props("ADMIN_EMAIL=user@example.com");
      expect(p.ADMIN_EMAIL.type).toBe("string");
      expect(p.ADMIN_EMAIL.format).toBe("email");
    });

    it("infers port constraints for PORT keys", () => {
      const p = props("PORT=8080\nAPI_PORT=3000");
      expect(p.PORT.type).toBe("integer");
      expect(p.PORT.minimum).toBe(1);
      expect(p.PORT.maximum).toBe(65535);
      expect(p.API_PORT.type).toBe("integer");
      expect(p.API_PORT.minimum).toBe(1);
      expect(p.API_PORT.maximum).toBe(65535);
    });

    it("falls back to string for unknown values", () => {
      const p = props("APP_NAME=my-app");
      expect(p.APP_NAME.type).toBe("string");
      expect(p.APP_NAME.format).toBeUndefined();
    });

    it("handles negative integers", () => {
      const p = props("OFFSET=-5");
      expect(p.OFFSET.type).toBe("integer");
    });

    it("handles empty values as string", () => {
      const p = props("EMPTY=");
      expect(p.EMPTY.type).toBe("string");
    });
  });

  describe("sensitive keys", () => {
    it("masks sensitive key descriptions instead of showing value", () => {
      const p = props("API_KEY=super-secret");
      expect(p.API_KEY.description).toBe("Secret value — provide your own");
    });

    it("does not include example values for sensitive keys", () => {
      const p = props("API_KEY=super-secret", { includeExamples: true });
      expect(p.API_KEY.examples).toBeUndefined();
    });
  });

  describe("strict mode", () => {
    it("marks all keys as required when strict is true", () => {
      const schema = schemaFrom("A=1\nB=2\nC=3", { strict: true });
      expect(schema.required).toEqual(["A", "B", "C"]);
    });

    it("omits required array when strict is false", () => {
      const schema = schemaFrom("A=1\nB=2");
      expect(schema.required).toBeUndefined();
    });
  });

  describe("includeExamples", () => {
    it("adds examples for non-sensitive keys", () => {
      const p = props("PORT=3000\nAPP_NAME=my-app", { includeExamples: true });
      expect(p.PORT.examples).toEqual([3000]);
      expect(p.APP_NAME.examples).toEqual(["my-app"]);
    });

    it("casts example values to correct types", () => {
      const p = props("DEBUG=true\nRATE=2.5\nPORT=80", { includeExamples: true });
      expect(p.DEBUG.examples).toEqual([true]);
      expect(p.RATE.examples).toEqual([2.5]);
      expect(p.PORT.examples).toEqual([80]);
    });

    it("does not add examples when includeExamples is false", () => {
      const p = props("PORT=3000");
      expect(p.PORT.examples).toBeUndefined();
    });
  });

  describe("accepts EnvEntry[] input", () => {
    it("works when given parsed entries directly", () => {
      const { entries } = parseEnv("PORT=3000\nDEBUG=true");
      const schema = generateSchema(entries) as Record<string, unknown>;
      const p = schema.properties as Record<string, any>;
      expect(p.PORT.type).toBe("integer");
      expect(p.DEBUG.type).toBe("boolean");
    });
  });

  describe("custom options", () => {
    it("uses custom title and description", () => {
      const schema = schemaFrom("A=1", {
        title: "My App Config",
        description: "Env vars for my app",
      });
      expect(schema.title).toBe("My App Config");
      expect(schema.description).toBe("Env vars for my app");
    });
  });

  describe("generateSchemaString", () => {
    it("returns a valid JSON string", () => {
      const str = generateSchemaString("PORT=3000");
      expect(() => JSON.parse(str)).not.toThrow();
      const parsed = JSON.parse(str);
      expect(parsed.$schema).toBe("http://json-schema.org/draft-07/schema#");
    });

    it("matches generateSchema output", () => {
      const obj = generateSchema("A=1\nB=hello");
      const str = generateSchemaString("A=1\nB=hello");
      expect(JSON.parse(str)).toEqual(obj);
    });
  });
});
