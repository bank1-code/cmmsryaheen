CREATE TABLE IF NOT EXISTS user_branch_assignments (
  userId INT NOT NULL,
  branchId INT NOT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_branch (userId, branchId),
  KEY idx_assignment_branch (branchId),
  CONSTRAINT fk_assignment_user FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_assignment_branch FOREIGN KEY (branchId) REFERENCES sections(id) ON DELETE CASCADE
);
