from dataclasses import dataclass


@dataclass
class TargetProgress:
    target: int
    saved_total: int
    article_saved: int
    journal_saved: int
    news_saved: int
    duplicate_total: int
    invalid_total: int
    error_total: int

    @property
    def percentage(self) -> float:
        if self.target <= 0:
            return 0.0
        return min(100.0, round((self.saved_total / self.target) * 100.0, 2))

    @property
    def remaining(self) -> int:
        return max(0, self.target - self.saved_total)

    @property
    def is_target_reached(self) -> bool:
        return self.target > 0 and self.saved_total >= self.target
