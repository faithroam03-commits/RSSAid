export type TextCardStyle = {
  backgroundColor?: string;
  color?: string;
  fontFamily?: "sans-serif" | "serif" | "monospace";
  textAlign?: "center" | "left";
};
export type LinkRecord = {
  id: number;
  url: string;
  title: string;
  thumbnail_url: string | null;
  image_fit: "cover" | "contain";
  text_content?: string | null;
  display_mode?: "image" | "text" | "video";
  text_style?: TextCardStyle | null;
  media_id?: number | null;
  genre: string;
enabled: number;
show_in_all?: number;
show_in_genre?: number;
created_at: string;
updated_at: string;
};
