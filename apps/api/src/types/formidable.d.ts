declare module 'formidable' {
  export interface FormidableOptions {
    maxFileSize?: number;
    maxTotalFileSize?: number;
    maxFiles?: number;
    maxFields?: number;
    maxFieldsSize?: number;
    minFileSize?: number;
    allowEmptyFiles?: boolean;
    keepExtensions?: boolean;
    multiples?: boolean;
    uploadDir?: string;
  }

  export interface File {
    filepath: string;
    originalFilename: string | null;
    mimetype: string | null;
    size: number;
  }

  export interface Form {
    parse(
      req: unknown,
      callback: (
        err: (Error & { code?: number }) | null,
        fields: Record<string, string[] | undefined>,
        files: Record<string, File[] | undefined>,
      ) => void,
    ): void;
  }

  export function formidable(options?: FormidableOptions): Form;
}
