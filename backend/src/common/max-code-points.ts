import { registerDecorator, ValidationOptions } from 'class-validator';

// Độ dài theo code point (`Array.from`), cùng cách đếm với `max_length` của
// Pydantic ở ai-api. `Length` của class-validator trừ U+FE0E/U+FE0F nên lệch.
export function CodePointLength(
  min: number,
  max: number,
  options?: ValidationOptions,
) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'codePointLength',
      target: target.constructor,
      propertyName,
      constraints: [min, max],
      options,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string') return false;
          const length = Array.from(value).length;
          return length >= min && length <= max;
        },
        defaultMessage() {
          return `${propertyName} must be between ${min} and ${max} characters`;
        },
      },
    });
}
