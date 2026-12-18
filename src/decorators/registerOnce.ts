import Metadata from "../metadata/index.js";

/**
 * The part of a class field decorator's context that adds initializers
 */
interface InitializerContext<T> {
  addInitializer: (initializer: (this: T) => void) => void;
}

/**
 * Adds a decorator initializer that registers metadata once per entity class.
 *
 * Field decorator initializers run on every construction, and the library
 * constructs an entity for every row it reads. The registration runs on the
 * first construction of each class and is skipped on later ones, so reads do
 * not rebuild schemas or replace metadata that initialization derived. See
 * `MetadataStorage.registerOnce`.
 * @param context - The decorator context
 * @param register - The registration, called with the instance being constructed
 */
function registerOnce<T extends object>(
  context: InitializerContext<T>,
  register: (this: T) => void
): void {
  const registration = {};

  context.addInitializer(function (this: T) {
    Metadata.registerOnce(this, registration, register);
  });
}

export default registerOnce;
