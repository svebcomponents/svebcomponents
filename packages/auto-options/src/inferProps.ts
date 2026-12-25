import { kebabize } from "@svebcomponents/utils";
import type { SvelteOptions } from "./extractSvelteOptionsProps.js";
import type {
  InferredSvelteOptionProps,
  PrimitiveType,
  PropSignature,
  TypedVariableDeclarator,
  Type,
  TypeDeclaration,
} from "./types.js";

const NON_SERIALIZABLE = "NonSerializable";
type ResolvedPropType = PrimitiveType | typeof NON_SERIALIZABLE | null;

// Svelte requires identifier keys in customElement.props, even when the
// source type or destructuring uses quoted keys. Leave non-identifiers to
// Svelte's own handling instead of emitting invalid or executable source.
export const propKey = (key: {
  type: string;
  name?: string;
  value?: unknown;
}) => {
  const name = key.type === "Identifier" ? key.name : key.value;
  return typeof name === "string" &&
    name !== "__proto__" &&
    /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(name)
    ? name
    : undefined;
};

/**
 * Resolve the type annotation once for both the converter and the docs.
 * Index and call signatures don't identify a named prop.
 */
export const resolvePropsTypeMembers = (
  declaration: TypedVariableDeclarator | undefined,
  types: ReadonlyMap<string, TypeDeclaration>,
) => {
  const members = new Map<string, PropSignature>();
  const visited = new Set<Type | TypeDeclaration>();
  const collect = (type: Type | TypeDeclaration | undefined) => {
    if (!type || visited.has(type)) return;
    visited.add(type);
    switch (type.type) {
      case "TSParenthesizedType":
      case "TSTypeAliasDeclaration":
        collect(type.typeAnnotation);
        return;
      case "TSTypeReference":
        collect(types.get(type.typeName.name));
        return;
      case "TSIntersectionType":
        type.types.forEach(collect);
        return;
      case "TSInterfaceDeclaration":
        for (const base of type.extends ?? []) {
          if (!base.typeArguments) collect(types.get(base.expression.name));
        }
        break;
      case "TSTypeLiteral":
        break;
      default:
        return;
    }
    const body = type.type === "TSTypeLiteral" ? type.members : type.body.body;
    for (const member of body) {
      if (
        (member.type !== "TSPropertySignature" &&
          !(member.type === "TSMethodSignature" && member.kind === "method")) ||
        member.computed
      )
        continue;
      const name = propKey(member.key);
      if (name) members.set(name, member);
    }
  };
  collect(declaration?.id.typeAnnotation?.typeAnnotation);
  return members;
};

/**
 * Memoization also guards cycles. While resolving an alias, a reference
 * back to it is unresolved and must use the non-reflecting fallback.
 */
const createTypeResolver = (types: ReadonlyMap<string, TypeDeclaration>) => {
  const cache = new Map<Type, ResolvedPropType>();
  const resolve = (type: Type): ResolvedPropType => {
    const cached = cache.get(type);
    if (cached !== undefined) return cached;
    cache.set(type, null);
    const result = resolveUncached(type);
    cache.set(type, result);
    return result;
  };

  const resolveUncached = (type: Type): ResolvedPropType => {
    switch (type.type) {
      case "TSStringKeyword":
        return "String";
      case "TSNumberKeyword":
        return "Number";
      case "TSBooleanKeyword":
        return "Boolean";
      case "TSArrayType":
      case "TSTupleType":
        return "Array";
      case "TSTypeLiteral":
        return "Object";
      case "TSFunctionType":
        return NON_SERIALIZABLE;
      case "TSParenthesizedType":
        return resolve(type.typeAnnotation);
      case "TSTypeOperator":
        return type.operator === "readonly"
          ? resolve(type.typeAnnotation)
          : null;
      case "TSLiteralType": {
        const literal =
          type.literal?.type === "UnaryExpression"
            ? type.literal.argument
            : type.literal;
        switch (typeof literal?.value) {
          case "number":
            return "Number";
          case "boolean":
            return "Boolean";
          case "string":
            return "String";
          default:
            return null;
        }
      }
      case "TSTypeReference": {
        const name = type.typeName.name;
        const declaration = types.get(name);
        if (declaration?.type === "TSInterfaceDeclaration") return "Object";
        if (declaration) return resolve(declaration.typeAnnotation);
        if (name === "Record") return "Object";
        if (name === "Array" || name === "ReadonlyArray") return "Array";
        if (name === "Snippet") return NON_SERIALIZABLE;
        return null;
      }
      case "TSUnionType": {
        const converters = new Set<ResolvedPropType>();
        for (const member of type.types) {
          if (
            member.type === "TSNullKeyword" ||
            member.type === "TSUndefinedKeyword"
          )
            continue;
          converters.add(resolve(member));
        }
        if (converters.has(NON_SERIALIZABLE)) return NON_SERIALIZABLE;
        if (converters.size <= 1)
          return converters.values().next().value ?? null;
        // Don't reflect potentially complex values just because another
        // alternative in the union is scalar.
        if (
          converters.has(null) ||
          converters.has("Array") ||
          converters.has("Object")
        )
          return null;
        console.warn(
          `[svebcomponents/auto-options] cannot infer a single attribute type for a union mixing [${[...converters].join(", ")}], falling back to "String". Specify the type explicitly via <svelte:options customElement={{ props }} /> to override.`,
        );
        return "String";
      }
      default:
        return null;
    }
  };
  return resolve;
};

/**
 * Explicit options win field by field. Only apply defaults once the TS
 * converter is known, otherwise overriding just the attribute or reflection
 * silently forces a String converter.
 */
export const inferProps = (
  options: SvelteOptions | null,
  declaration: TypedVariableDeclarator | undefined,
  members: Map<string, PropSignature>,
  types: ReadonlyMap<string, TypeDeclaration>,
): InferredSvelteOptionProps => {
  const explicit = options?.customElementOptions?.props?.propValues;
  const names = new Set([...Object.keys(explicit ?? {}), ...members.keys()]);
  const pattern = declaration?.id;
  if (pattern?.type === "ObjectPattern") {
    for (const property of pattern.properties) {
      if (property.type !== "Property" || property.computed) continue;
      const name = propKey(property.key);
      if (name) names.add(name);
    }
  }

  const resolve = createTypeResolver(types);
  const props: InferredSvelteOptionProps = Object.create(null);
  for (const name of names) {
    const override = explicit?.[name];
    const member = members.get(name);
    // Svelte's parser has already validated each option's value and type.
    const configuredType = override?.type;
    const inferred =
      configuredType ??
      (member?.type === "TSMethodSignature"
        ? NON_SERIALIZABLE
        : member?.typeAnnotation
          ? resolve(member.typeAnnotation.typeAnnotation)
          : "String");
    if (inferred === NON_SERIALIZABLE && !override) {
      props[name] = { isNonSerializable: true };
      continue;
    }
    const type = inferred === NON_SERIALIZABLE ? "String" : inferred;
    props[name] = {
      attributeName: override?.attribute ?? kebabize(name),
      type: type ?? "String",
      isReflected:
        override?.reflect ??
        (type === "String" || type === "Number" || type === "Boolean"),
    };
  }
  return props;
};
