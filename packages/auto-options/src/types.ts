import type { VariableDeclarator } from "estree";
import { type AST } from "svelte/compiler";

export type PrimitiveType =
  "Array" | "Boolean" | "Number" | "Object" | "String";

export interface SvelteOptionProp {
  attributeName?: string | undefined;
  isReflected?: boolean | undefined;
  type?: PrimitiveType | undefined;
  // props with non-serializable types (functions, snippets) must not get attribute metadata,
  // they are exposed as JS properties on the custom element only
  isNonSerializable?: boolean | undefined;
}

export interface InferredSvelteOptionProps {
  [propName: string]: SvelteOptionProp;
}

// Svelte exposes ESTree types. Describe the subset of TypeScript nodes
// consumed by the analyzer without adding a parser dependency.
export interface TypedVariableDeclarator extends VariableDeclarator {
  id: VariableDeclarator["id"] & {
    typeAnnotation?: TypeAnnotation;
  };
}

interface Identifier extends AST.BaseNode {
  type: "Identifier";
  name: string;
}

interface TSTypeReference extends AST.BaseNode {
  type: "TSTypeReference";
  typeName: Identifier;
}

interface TSStringKeyword extends AST.BaseNode {
  type: "TSStringKeyword";
}

interface TSNumberKeyword extends AST.BaseNode {
  type: "TSNumberKeyword";
}

interface TSBooleanKeyword extends AST.BaseNode {
  type: "TSBooleanKeyword";
}

interface TSArrayType extends AST.BaseNode {
  type: "TSArrayType" | "TSTupleType";
}

interface TSParenthesizedType extends AST.BaseNode {
  type: "TSParenthesizedType";
  typeAnnotation: Type;
}

interface TSTypeOperator extends AST.BaseNode {
  type: "TSTypeOperator";
  operator: string;
  typeAnnotation: Type;
}

interface Literal extends AST.BaseNode {
  type: "Literal";
  value: number | string | boolean;
}

interface TSLiteralType extends AST.BaseNode {
  type: "TSLiteralType";
  literal?: Literal | { type: "UnaryExpression"; argument: Literal };
}

interface TSTypeLiteral extends AST.BaseNode {
  type: "TSTypeLiteral";
  members: TypeMember[];
}

interface TSCompoundType extends AST.BaseNode {
  type: "TSUnionType" | "TSIntersectionType";
  types: Type[];
}

interface TSFunctionType extends AST.BaseNode {
  type: "TSFunctionType";
}

interface TSNullKeyword extends AST.BaseNode {
  type: "TSNullKeyword";
}

interface TSUndefinedKeyword extends AST.BaseNode {
  type: "TSUndefinedKeyword";
}

interface TypeAnnotation extends AST.BaseNode {
  typeAnnotation: Type;
}

interface TypeAliasDeclaration extends AST.BaseNode {
  type: "TSTypeAliasDeclaration";
  id: Identifier;
  typeAnnotation: Type;
}

export interface PropSignature extends AST.BaseNode {
  type: "TSPropertySignature" | "TSMethodSignature";
  key: Identifier | Literal;
  computed: boolean;
  optional?: boolean;
  kind?: string;
  typeAnnotation?: TypeAnnotation;
}

type TypeMember =
  | PropSignature
  | {
      type:
        | "TSIndexSignature"
        | "TSCallSignatureDeclaration"
        | "TSConstructSignatureDeclaration";
    };

interface InterfaceBody extends AST.BaseNode {
  type: "TSInterfaceBody";
  body: TypeMember[];
}

export interface InterfaceDeclaration extends AST.BaseNode {
  type: "TSInterfaceDeclaration";
  id: Identifier;
  extends?: { expression: Identifier; typeArguments?: unknown }[];
  body: InterfaceBody;
}

export type Type =
  | TSTypeReference
  | TSParenthesizedType
  | TSTypeOperator
  | TSArrayType
  | TSStringKeyword
  | TSNumberKeyword
  | TSTypeLiteral
  | TSLiteralType
  | TSBooleanKeyword
  | TSCompoundType
  | TSFunctionType
  | TSNullKeyword
  | TSUndefinedKeyword;

export type TypeDeclaration = InterfaceDeclaration | TypeAliasDeclaration;
