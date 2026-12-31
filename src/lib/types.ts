export interface Ingredient { slug: string; name: string; category: string; colour: string; contains: string[]; piece_g: number | null; density_g_ml: number | null; description: string; flavour?: string; texture?: string; aroma?: string; prep?: string; storage?: string; storage_source?: string; origin?: string; uses?: string; aliases: string[] }
export interface Video { provider: 'youtube' | 'vimeo' | 'dailymotion' | 'other'; external_id: string | null; url: string; title: string; channel: string; embeddable: boolean }
export interface RecipeIngredient { section: string; ingredient_slug: string | null; name: string; qty: string | null; unit: string; note: string; optional: boolean }
export interface RecipeStep { section: string; body: string; timer_seconds: number | null; timer_label: string; uses: number[]; image_path: string | null }
export interface Art { bg: string; vessel: string; layers: string }
export interface Author { id: string; username: string; display_name: string; avatar_path: string | null }
export interface RecipeCard { id: string; slug?: string | null; owner_id: string | null; title: string; description: string; image_path: string | null; art: Art | null; cuisine_slug: string | null; meal_types: string[]; diets: string[]; servings: string; prep_min: number; cook_min: number; rest_min: number; difficulty: number; provenance: 'curated' | 'user' | 'imported' | 'demo' | 'web'; author?: Author | null; rating_sum?: number; rating_count?: number; published_at?: string | null }
/** Where a web recipe came from. `guessed`: the source gives no servings. `totalOnly`: it gives one time for everything. */
export interface WebInfo { source: 'mealdb' | 'wikibooks'; url: string; original: string | null; place: string; guessed: boolean; totalOnly?: boolean; photo?: { by: string; license: string; url: string } }
export interface Recipe extends RecipeCard { gallery: string[]; categories: string[]; tags: string[]; equipment: string[]; techniques: string[]; visibility: 'private' | 'public'; attribution: string; variation_of: string | null; variation_note: string; archived: boolean; moderation_status?: string; version: number; created_at: string; updated_at: string; deleted_at?: string | null; ingredients: RecipeIngredient[]; steps: RecipeStep[]; videos: Video[]; comment_count?: number; web?: WebInfo }
export interface Technique { slug: string; name: string; summary: string; equipment: string[]; preparation: string; mistakes: string[]; tips: string[]; steps: string[]; videos: Video[] }
export interface Cuisine { slug: string; name: string; country: string; summary: string; context: string; dishes: string[]; methods: string[]; source_slug: string | null; regions: { name: string; note: string }[] }
export interface Substitution { original: string; alternative: string; ratio: string; reason: string; flavour: string; texture: string; implications: string; limits: string }
export interface Relation { a: string; b: string; kind: 'pairing' | 'similar' | 'texture' | 'regional' | 'traditional'; note: string }
export interface Source { slug: string; title: string; publisher: string; url: string }
export interface Catalog { version: string; sources: Source[]; cuisines: Cuisine[]; ingredients: Ingredient[]; substitutions: Substitution[]; relations: Relation[]; techniques: Technique[]; recipes: Recipe[] }

export interface Row { id: string; version: number; created_at: string; updated_at: string; deleted_at?: string | null }
export interface PantryItem extends Row { ingredient_slug: string | null; name: string; qty: string | null; unit: string; category: string; location: string; purchased_on: string | null; expires_on: string | null; note: string; available: boolean }
export interface ShoppingList extends Row { name: string; archived: boolean }
export interface ShoppingItem extends Row { list_id: string; ingredient_slug: string | null; name: string; qty: string | null; unit: string; category: string; checked: boolean; note: string }
export interface PlannedMeal extends Row { on_date: string; slot: string; recipe_id: string | null; title: string; servings: string | null; note: string }
export interface CookingSession extends Row { recipe_id: string | null; title: string; servings: string; step_count: number; completed_steps: number[]; current_step: number; status: 'active' | 'done' | 'abandoned'; started_at: string; finished_at: string | null; reflection: string }
export interface RecipeNote extends Row { recipe_id: string | null; step: number | null; body: string; conflict_of: string | null }
export interface Collection extends Row { name: string; description: string; visibility: 'private' | 'public' }
export interface CollectionRecipe extends Row { collection_id: string; recipe_id: string }
export interface Bookmark extends Row { recipe_id: string }
export interface Preferences extends Row { diets: string[]; cuisines: string[]; units: 'metric' | 'imperial'; household: number; assume_staples: boolean; keep_awake: boolean; timer_sound: boolean; timer_notify: boolean; onboarded: boolean }
export interface Tables { recipes: Recipe; pantry_items: PantryItem; shopping_lists: ShoppingList; shopping_list_items: ShoppingItem; planned_meals: PlannedMeal; cooking_sessions: CookingSession; recipe_notes: RecipeNote; collections: Collection; collection_recipes: CollectionRecipe; recipe_bookmarks: Bookmark; user_preferences: Preferences }
export type Entity = keyof Tables;
export const ENTITIES: Entity[] = ['recipes', 'pantry_items', 'shopping_lists', 'shopping_list_items', 'planned_meals', 'cooking_sessions', 'recipe_notes', 'collections', 'collection_recipes', 'recipe_bookmarks', 'user_preferences'];
export interface Profile { id: string; username: string | null; display_name: string; bio: string; avatar_path: string | null; interests: string[]; is_public: boolean }
