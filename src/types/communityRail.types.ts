// Shared DTO types for the community right-rail reads. Kept out of the
// service module because the codebase uses CommonJS `export =` services.

export interface CommunityRailUserDTO {
  id: number;
  nickname: string;
  avatar: string | null;
}

export interface CommunityRailProductDTO {
  id: number;
  name: string;
  image: string | null;
}

export interface CommunityRecentRedemptionDTO {
  id: number;
  user: CommunityRailUserDTO | null;
  product: CommunityRailProductDTO | null;
  cost_points: number | null;
  created_at: Date;
}

export interface CommunityWeeklyTopEarnerDTO {
  position: number;
  user: CommunityRailUserDTO;
  points: number;
}
