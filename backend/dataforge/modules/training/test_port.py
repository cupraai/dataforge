from __future__ import annotations

import unittest

from dataforge.modules.training.port import LOSS_GRAPH_MAX_POINTS, loss_points, validate_lora_name


class ValidateLoraNameTests(unittest.TestCase):
    def test_rejects_names_that_would_escape_the_training_folder(self) -> None:
        for name in ("", "..", ".", "sub/name", "sub\\name", "name?"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                validate_lora_name(name)

    def test_accepts_a_plain_name(self) -> None:
        validate_lora_name("sample_train_v1")


class LossPointsTests(unittest.TestCase):
    def test_keeps_every_step_of_a_short_run(self) -> None:
        points = loss_points([(1, 0.5), (2, 0.25)])

        self.assertEqual([(point.step, point.loss) for point in points], [(1, 0.5), (2, 0.25)])

    def test_averages_a_long_run_into_a_bounded_number_of_points(self) -> None:
        steps = [(step, 1.0 if step % 2 else 0.0) for step in range(1, 10_001)]

        points = loss_points(steps)

        self.assertLessEqual(len(points), LOSS_GRAPH_MAX_POINTS)
        self.assertEqual(points[-1].step, 10_000)
        self.assertTrue(all(abs(point.loss - 0.5) < 0.05 for point in points))

    def test_a_log_whose_steps_start_over_stays_bounded(self) -> None:
        steps = [(step, 0.5) for step in range(1, 100_001)] + [
            (step, 0.25) for step in range(1, 11)
        ]

        points = loss_points(steps)

        self.assertLessEqual(len(points), LOSS_GRAPH_MAX_POINTS)
        self.assertEqual([point.step for point in points], sorted(point.step for point in points))
        self.assertEqual(points[-1].step, 100_000)

    def test_leaves_out_losses_that_are_not_numbers(self) -> None:
        points = loss_points([(1, float("nan")), (2, float("inf")), (3, 0.1)])

        self.assertEqual([point.step for point in points], [3])

    def test_no_steps_no_points(self) -> None:
        self.assertEqual(loss_points([]), [])


if __name__ == "__main__":
    unittest.main()
